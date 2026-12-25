//=====================================================================
//File: src/strategyBuilder/strategyevaluation/strategyRuleEvaluator.ts
//=====================================================================

import {
    calculateStrategyIndicator,
    getSupportedStrategyIndicators
} from "../strategyIndicatorRegistry";

import type { StrategyCandle } from "../strategytypes/StrategyCandle";

export type StrategyRuleOperator =
    | "crosses above"
    | "crosses below"
    | "is above"
    | "is below"
    | "equals"
    | "is rising"
    | "is falling";

export interface StrategyRule {
    id: number;
    left: string;
    period: number;
    operator: StrategyRuleOperator;
    rightType: "value" | "indicator";
    right: string;
    rightPeriod: number;
    value: number;
    join: "AND" | "OR";
}

interface RuleSeries {
    rule: StrategyRule;
    left: number[];
    right: number[];
}

function getSeries(
    indicator: string,
    candles: StrategyCandle[],
    period: number
): number[] {
    if (!getSupportedStrategyIndicators().includes(indicator)) {
        throw new Error(
            `Indicator "${indicator}" is not supported by the historical numeric registry.`
        );
    }

    const result = calculateStrategyIndicator(
        indicator,
        candles,
        period
    );

    const output = Object.values(result)[0];

    if (!output || output.length !== candles.length) {
        throw new Error(
            `Indicator "${indicator}" returned an invalid historical series.`
        );
    }

    return output;
}

function evaluateOperator(
    operator: StrategyRuleOperator,
    currentLeft: number,
    previousLeft: number,
    currentRight: number,
    previousRight: number
): boolean {
    if (
        ![
            currentLeft,
            previousLeft,
            currentRight,
            previousRight
        ].every(Number.isFinite)
    ) {
        return false;
    }

    switch (operator) {
        case "crosses above":
            return previousLeft <= previousRight &&
                currentLeft > currentRight;

        case "crosses below":
            return previousLeft >= previousRight &&
                currentLeft < currentRight;

        case "is above":
            return currentLeft > currentRight;

        case "is below":
            return currentLeft < currentRight;

        case "equals":
            return Math.abs(currentLeft - currentRight) < 0.00001;

        case "is rising":
            return currentLeft > previousLeft;

        case "is falling":
            return currentLeft < previousLeft;

        default:
            return false;
    }
}

export function evaluateStrategyRules(
    candles: StrategyCandle[],
    rules: StrategyRule[]
): boolean[] {
    if (!candles.length) {
        return [];
    }

    if (!rules.length) {
        throw new Error(
            "Add at least one entry condition before evaluating the strategy."
        );
    }

    const prepared: RuleSeries[] = rules.map(rule => {
        if (
            !Number.isInteger(rule.period) ||
            rule.period < 1 ||
            (rule.rightType === "indicator" &&
                (!Number.isInteger(rule.rightPeriod) ||
                    rule.rightPeriod < 1))
        ) {
            throw new Error(
                `Invalid indicator period in strategy rule ${rule.id}.`
            );
        }

        const left = getSeries(
            rule.left,
            candles,
            rule.period
        );

        const right = rule.rightType === "indicator"
            ? getSeries(rule.right, candles, rule.rightPeriod)
            : candles.map(() => rule.value);

        return { rule, left, right };
    });

    return candles.map((_, index) => {
        if (index < 1) return false;

        let combined = false;

        for (let ruleIndex = 0; ruleIndex < prepared.length; ruleIndex++) {
            const item = prepared[ruleIndex];

            const matched = evaluateOperator(
                item.rule.operator,
                item.left[index],
                item.left[index - 1],
                item.right[index],
                item.right[index - 1]
            );

            if (ruleIndex === 0) {
                combined = matched;
            } else if (item.rule.join === "OR") {
                combined = combined || matched;
            } else {
                combined = combined && matched;
            }
        }

        return combined;
    });
}
