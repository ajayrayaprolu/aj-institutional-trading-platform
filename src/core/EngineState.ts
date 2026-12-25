//\src\core\EngineState.ts

export const EngineState = {
  SCAN: "SCAN",
  ARMED: "ARMED",
  CONFIRMED: "CONFIRMED",
  EXECUTED: "EXECUTED",
  MANAGE: "MANAGE",
  CLOSED: "CLOSED"
} as const;

export type EngineState =
  (typeof EngineState)[keyof typeof EngineState];
