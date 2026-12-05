//==========================================
// server/deltaexchange/probe-candles.ts
//
// Probe Delta candle endpoints for one option product,
// printing the full error bodies so the failing
// parameter is visible.
//
//   npx tsx server/deltaexchange/probe-candles.ts [symbol]
//==========================================

import axios from "axios";

const REST_API =
    process.env.DELTA_API_BASE ??
    "https://api.india.delta.exchange";

const SYMBOL =
    process.argv[2] ?? "P-BTC-83500-231026";

interface DeltaProbeProduct {
    symbol: string;
    id: number;
    contract_type?: string;
    state?: string;
    settlement_time?: string;
}

async function main() {

    // 1. Resolve the product
    const prodRes = await axios.get(
        `${REST_API}/v2/products`,
        { timeout: 20000 }
    );

    const productRows: unknown = prodRes.data?.result;
    const product = Array.isArray(productRows)
        ? productRows.find(
            (value: unknown): value is DeltaProbeProduct =>
                typeof value === "object" &&
                value !== null &&
                "symbol" in value &&
                value.symbol === SYMBOL &&
                "id" in value &&
                typeof value.id === "number"
        )
        : undefined;

    if (!product) {
        console.log(`product not found: ${SYMBOL}`);
        return;
    }

    console.log(
        `product: symbol=${product.symbol} id=${product.id} ` +
        `type=${product.contract_type} state=${product.state} ` +
        `settlement=${product.settlement_time}`
    );

    const end = Math.floor(Date.now() / 1000);
    const start = end - 7 * 86400;

    const variants: Array<Record<string, unknown>> = [
        { product_id: product.id, resolution: "5m", start, end },
        { symbol: SYMBOL, resolution: "5m", start, end },
        { product_id: product.id, resolution: "60", start, end },
        { symbol: SYMBOL, resolution: "60", start, end },
        { product_id: String(product.id), resolution: "1m", start, end }
    ];

    for (const params of variants) {

        const label = JSON.stringify({
            kind: params.product_id !== undefined ? "product_id" : "symbol",
            resolution: params.resolution
        });

        try {

            const r = await axios.get(
                `${REST_API}/v2/history/candles`,
                { params, timeout: 15000 }
            );

            const rows = r?.data?.result;

            console.log(
                `${label}: OK, ${Array.isArray(rows) ? rows.length : "??"} candles` +
                (Array.isArray(rows) && rows.length
                    ? ` last=${JSON.stringify(rows[rows.length - 1])}`
                    : "")
            );

        } catch (error: unknown) {
            const response = axios.isAxiosError(error) ? error.response : undefined;
            const details =
                response?.data ??
                (error instanceof Error ? error.message : String(error));

            console.log(
                `${label}: FAIL ${response?.status ?? ""} ` +
                `${JSON.stringify(details).slice(0, 300)}`
            );
        }
    }
}

main().catch((error: unknown) => {
    const response = axios.isAxiosError(error) ? error.response : undefined;
    console.error(
        "probe failed:",
        response?.status,
        error instanceof Error ? error.message : String(error)
    );
    process.exit(1);
});
