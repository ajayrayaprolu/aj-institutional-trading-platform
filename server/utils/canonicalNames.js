// One company name per NSE symbol, the same for every broker (source: Fyers equity master).
import { searchFyersEquities } from "../fyers/equityMaster.js";

export default function canonicalNames(req, res, next) {
    const send = res.json.bind(res);
    res.json = (body) => {
        if (Array.isArray(body?.results)) {
            body.results = body.results.map((row) => {
                const symbol = String(row?.symbol ?? "").toUpperCase().replace(/-EQ$/, "");
                if (!symbol || row.optionType) return row;
                const match = searchFyersEquities(symbol, 20).find((item) => String(item.symbol).toUpperCase() === symbol);
                return match ? { ...row, name: match.companyName, companyName: match.companyName, displayName: match.companyName } : row;
            });
        }
        return send(body);
    };
    next();
}