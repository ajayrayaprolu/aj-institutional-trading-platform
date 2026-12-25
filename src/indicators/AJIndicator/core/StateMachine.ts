/**
 * Commits deterministic trade lifecycle transitions.
 *
 * Responsibilities:
 * - Convert validated strategy, context, authority, execution, and position
 *   inputs into one lifecycle state.
 * - Commit no more than one state transition per evaluation.
 * - Treat execution-plan approval separately from execution acknowledgement.
 * - Emit BUY/SELL markers only for confirmed lifecycle entry events.
 * - Leave signal detection, risk calculation, sizing, and exit evaluation to
 *   their dedicated engines.
 * - Permit re-entry only when ReEntryEngine confirms eligibility.
 *
 * Lifecycle: SCAN → ARMED → CONFIRMED → EXECUTED → MANAGE → CLOSED.
 * ExitEngine supplies exit conditions; StateMachine consumes the resulting
 * lifecycle event without recalculating exit logic.
 */

import { EngineState } from "../core/EngineState";
import type { StateMachineInputs } from "./StateMachineTypes";
import type { StateMachineResult } from "./StateMachineResult";

export class StateMachine {

  // LIFECYCLE MEMORY

  private static lifecycleCache =

    new Map<
      string,
      {
        engineState: EngineState;
        signalBar: number;
        lastBias: number;
      }
    >();

  evaluate(
    inputs: StateMachineInputs
  ): StateMachineResult {

    // ROUTER

    const routeAISMC =
      inputs.enableAITradeSafety &&
      inputs.enableAISMCMode;

    const routeAI =
      inputs.enableAITradeSafety &&
      !inputs.enableAISMCMode;

    const routeOriginal =
      !inputs.enableAITradeSafety;

    // SCAN
    // Pine:
    // Opportunity only.
    // Never depends on Authority.

    const stateScanReady =

      !inputs.tradeLifecycleLocked &&
      !inputs.isMirrorOptionChart &&
      inputs.tradeScore >= inputs.minimumTradeScore &&
      inputs.tradeDirectionFinal !== 0;

    // MODE VALIDATION

    const genericReady =

      routeAISMC
        ? inputs.common_aiSmcCoreReady
        : routeAI
          ? inputs.common_aiCoreReady
          : inputs.common_originalCoreReady;

    // PER-CHART LIFECYCLE KEY

    const lifecycleKey =
      inputs.ajRuntime.chartId
      ??
      inputs.ajRuntime.symbol
      ??
      inputs.runtime.symbol
      ??
      inputs.runtime.datasource
      ??
      "GLOBAL";

    // RESTORE PREVIOUS LIFECYCLE

    const previous =
      StateMachine.lifecycleCache.get(
        lifecycleKey
      );

    // RV-11
    // ENGINE STATE VALIDATION
    // Root cause, confirmed from the RV-10 trace: inputs.engineState
    // arrives as the number 0, not the string "SCAN". `0 ?? EngineState
    // .SCAN` evaluates to 0 because ?? only falls back on null/
    // undefined, never on 0. That numeric 0 then fails every
    // `engineState === EngineState.SCAN` check below (a number can
    // never strictly-equal a string), so SCAN -> ARMED could never
    // fire even with stateScanReady true every cycle — and the bad
    // value re-caches itself forever.

    const validEngineStates: readonly string[] =
      Object.values(EngineState);

    const rawEngineState =
      previous?.engineState
      ??
      inputs.engineState;

    let engineState: EngineState =
      typeof rawEngineState === "string" &&
        validEngineStates.includes(rawEngineState)
        ? (rawEngineState as EngineState)
        : EngineState.SCAN;

    // CONFIRM

    const stateConfirmReady =
      engineState === EngineState.ARMED &&
      genericReady &&
      inputs.executionAllowed &&
      inputs.tradeDirectionFinal !== 0;

    let signalBar =
      previous?.signalBar
      ??
      inputs.signalBar
      ??
      -1;

    let lastBias =
      previous?.lastBias
      ??
      inputs.lastBias
      ??
      0;

    let enteredArmed = false;
    let enteredConfirmed = false;
    let enteredExecuted = false;
    let enteredManage = false;
    let enteredClosed = false;

    // LIFECYCLE TRANSITION
    // IMPORTANT:
    // Only ONE lifecycle transition is permitted per
    // evaluate() call.

    switch (engineState) {

      // CLOSED -> SCAN

      case EngineState.CLOSED: {

        engineState =
          EngineState.SCAN;

        break;
      }

      // SCAN -> ARMED

      case EngineState.SCAN: {

        if (
          stateScanReady
        ) {
          engineState =
            EngineState.ARMED;

          signalBar =
            inputs.barIndex;

          lastBias =
            inputs.tradeDirectionFinal;

          enteredArmed =
            true;
        }

        break;
      }

      // ARMED -> CONFIRMED

      case EngineState.ARMED: {

        if (
          stateConfirmReady
        ) {
          engineState =
            EngineState.CONFIRMED;

          enteredConfirmed =
            true;
        }

        break;
      }

      // CONFIRMED -> EXECUTED

      case EngineState.CONFIRMED: {

        if (
          inputs.executionAcknowledged
        ) {
          engineState =
            EngineState.EXECUTED;

          enteredExecuted =
            true;
        }

        break;
      }

      // EXECUTED -> MANAGE

      case EngineState.EXECUTED: {

        if (
          inputs.positionOpen
        ) {
          engineState =
            EngineState.MANAGE;

          enteredManage =
            true;
        }

        break;
      }

      // MANAGE -> CLOSED

      case EngineState.MANAGE: {

        if (
          inputs.positionClosed
        ) {
          engineState =
            EngineState.CLOSED;

          enteredClosed =
            true;
        }

        break;
      }

      // INVALID STATE

      default: {

        engineState =
          EngineState.SCAN;

        break;
      }
    }

    // SAVE LIFECYCLE
    // OLD
    //        StateMachine.lifecycleCache.set(
    //            lifecycleKey,
    //            {
    //                engineState,
    //                signalBar,
    //                lastBias
    //            }
    //        );
    //        //--------------------------------------------------
    //        // RV-10 STATE MACHINE TRACE (Temporary)
    //        //
    //        // Confirmed by enumerating every console tag across 3
    //        // separate log captures: this file has never printed
    //        // anything. AJPipelineTrace.stage() receives this exact
    //        // data too but also produces no visible output. This is
    //        // the only way to see these values right now.
    //        //--------------------------------------------------
    //        console.group("[RV-10 STATE MACHINE]", lifecycleKey);
    //        console.table({
    //            gates: {
    //                tradeLifecycleLocked: inputs.tradeLifecycleLocked,
    //                isMirrorOptionChart: inputs.isMirrorOptionChart,
    //                tradeScore: inputs.tradeScore,
    //                minimumTradeScore: inputs.minimumTradeScore,
    //                tradeDirectionFinal: inputs.tradeDirectionFinal,
    //                executionAllowed: inputs.executionAllowed
    //            }
    //        });
    //        console.table({
    //            readiness: {
    //                routeAISMC,
    //                routeAI,
    //                routeOriginal,
    //                stateScanReady,
    //                genericReady,
    //                stateConfirmReady
    //            }
    //        });
    //        console.table({
    //            executedGate: {
    //                canEnter: inputs.canEnter,
    //                entryPrice: inputs.entryPrice,
    //                executionAcknowledged: inputs.executionAcknowledged,
    //                positionOpen: inputs.positionOpen,
    //                positionClosed: inputs.positionClosed
    //            }
    //        });
    //        console.groupEnd();
    //        return{

    // NEW
    StateMachine.lifecycleCache.set(
      lifecycleKey,
      {
        engineState,
        signalBar,
        lastBias
      }
    );

    return {

      routeAISMC,
      routeAI,
      routeOriginal,

      stateScanReady,
      genericReady,
      stateConfirmReady,

      confirmEvent:
        stateConfirmReady,

      cryptoReady_SCAN: stateScanReady,
      cryptoReady_CONFIRM: stateConfirmReady,

      indiaReady_SCAN: stateScanReady,
      indiaReady_CONFIRM: stateConfirmReady,

      indexTradeRunning: false,
      masterTradeMirror: false,
      engineState,
      signalBar,
      lastBias,
      bias: lastBias,
      enteredScan: false,
      enteredArmed,
      enteredConfirmed,
      enteredExecuted,
      enteredManage,
      enteredClosed,

      stateChanged:
        enteredArmed ||
        enteredConfirmed ||
        enteredExecuted ||
        enteredManage ||
        enteredClosed,

      readyForExecution:
        engineState === EngineState.EXECUTED ||
        engineState === EngineState.MANAGE
    };

  }

}
