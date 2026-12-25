/**
 * Builds broker-independent option symbols from an underlying, strike,
 * option side, and expiry date.
 */

export class OptionSymbolBuilder {

  // BUILD

  static build(
    underlying: string,
    strike: number,
    optionType: string,
    expiry: Date
  ): string {

    // OPTION SIDE VALIDATION
    optionType =
      optionType === "CE"
        ? "CE"
        : "PE";

    // VALIDATION
    if (
      !underlying ||
      !strike ||
      !optionType ||
      !expiry
    ) {
      return "-";
    }

    // DATE PARTS
    const day =
      expiry
        .getDate()
        .toString()
        .padStart(
          2,
          "0"
        );

    const month =
      expiry
        .toLocaleString(
          "en-US",
          {
            month: "short"
          }
        )
        .toUpperCase();

    // NORMALIZE SYMBOL
    const symbol =
      underlying
        .replace(
          " ",
          ""
        )
        .toUpperCase();

    // NORMALIZE OPTION TYPE
    const type =
      optionType
        .toUpperCase();

    // FORMAT
    // Example:
    // NIFTY 09JUL 25500CE
    // BANKNIFTY 09JUL 57000PE
    return (

      symbol +

      " " +

      day +

      month +

      " " +

      Math.round(
        strike
      )

      +

      type

    );

  }

}
