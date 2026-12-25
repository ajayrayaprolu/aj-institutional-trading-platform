//=======================
// .\src\runtime\platform\BacktestHost.ts
//============================
import { BacktestEngine } from "../../strategyBacktest/BacktestEngine";
import type {Signal} from "../signals/Signal";

export class BacktestHost {

  static evaluate(

    signals: Signal[]

  ) {

    return BacktestEngine.run(
      signals
    );

  }

}

