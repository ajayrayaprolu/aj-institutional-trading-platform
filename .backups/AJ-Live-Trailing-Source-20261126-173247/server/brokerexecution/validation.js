// File : server/brokerexecution/validation.js
const ALLOWED_EXCHANGES = new Set(["NSE", "NFO", "BSE", "BFO", "CDS", "BCD", "MCX"]);
const ALLOWED_PRODUCTS = new Set(["CNC", "MIS", "NRML", "CO", "BO", "MTF"]);
const ALLOWED_SIDES = new Set(["BUY", "SELL"]);
const ALLOWED_TYPES = new Set(["MARKET", "LIMIT", "SL", "SL-M"]);

export class OrderValidationError extends Error {
  constructor(message, code = "INVALID_ORDER_REQUEST") {
    super(message);
    this.name = "OrderValidationError";
    this.code = code;
    this.httpStatus = 400;
  }
}

function number(value) {
  if (value === undefined || value === null || value === "") return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

export function validateOrderIntent(input = {}) {
  const symbol = String(input.symbol ?? "").trim();
  const brokerSymbol = String(input.brokerSymbol ?? input.securityId ?? input.security_id ?? symbol).trim();
  const exchange = String(input.exchange ?? "").trim().toUpperCase();
  const product = String(input.product ?? "").trim().toUpperCase();
  const side = String(input.side ?? input.action ?? "").trim().toUpperCase();
  const orderType = String(input.orderType ?? input.pricetype ?? "MARKET").trim().toUpperCase();
  const quantity = number(input.quantity ?? input.qty);
  const rawLotSize = input.lotSize ?? input.lot_size;
  const lotSize = rawLotSize == null || rawLotSize === "" ? null : number(rawLotSize);
  const limitPrice = number(input.limitPrice ?? input.price);
  const triggerPrice = number(input.triggerPrice ?? input.trigger_price);
  const clientRequestId = String(input.clientRequestId ?? input.client_request_id ?? "").trim();
  const instrumentId = String(input.instrumentId ?? input.brokerInstrumentId ?? input.token ?? "").trim();
  const validity = String(input.validity ?? "DAY").trim().toUpperCase();
  const rawDisclosedQuantity = input.disclosedQuantity ?? input.disclosed_quantity;
  const disclosedQuantity = rawDisclosedQuantity === undefined || rawDisclosedQuantity === null || rawDisclosedQuantity === ""
    ? 0
    : number(rawDisclosedQuantity);
  const marketProtectionPercent = input.marketProtectionPercent == null ? "" : String(input.marketProtectionPercent).trim();
  const deviceId = input.deviceId == null ? "" : String(input.deviceId).trim();

  if (!symbol || symbol.length > 160 || /[\r\n\0]/.test(symbol)) throw new OrderValidationError("A valid canonical symbol is required.", "INVALID_SYMBOL");
  if (!brokerSymbol || brokerSymbol.length > 160 || /[\r\n\0]/.test(brokerSymbol)) throw new OrderValidationError("A valid broker-native symbol or security ID is required.", "INVALID_BROKER_SYMBOL");
  if (!ALLOWED_EXCHANGES.has(exchange)) throw new OrderValidationError("Exchange is missing or unsupported.", "INVALID_EXCHANGE");
  if (!ALLOWED_PRODUCTS.has(product)) throw new OrderValidationError("Product is missing or unsupported.", "INVALID_PRODUCT");
  if (!ALLOWED_SIDES.has(side)) throw new OrderValidationError("Side must be BUY or SELL.", "INVALID_SIDE");
  if (!ALLOWED_TYPES.has(orderType)) throw new OrderValidationError("Order type must be MARKET, LIMIT, SL or SL-M.", "INVALID_ORDER_TYPE");
  if (!Number.isInteger(quantity) || quantity <= 0 || quantity > 1_000_000) {
    throw new OrderValidationError("Quantity must be a positive integer within the configured hard bound.", "INVALID_QUANTITY");
  }
  if (lotSize !== null && (!Number.isInteger(lotSize) || lotSize <= 0 || lotSize > 1_000_000)) {
    throw new OrderValidationError("Lot size must be a positive whole number.", "INVALID_LOT_SIZE");
  }
  if (orderType === "LIMIT" && (limitPrice === null || limitPrice <= 0)) {
    throw new OrderValidationError("A positive limit price is required for LIMIT orders.", "INVALID_LIMIT_PRICE");
  }
  if (["SL", "SL-M"].includes(orderType) && (triggerPrice === null || triggerPrice <= 0)) {
    throw new OrderValidationError("A positive trigger price is required for stop orders.", "INVALID_TRIGGER_PRICE");
  }
  if (orderType === "SL" && (limitPrice === null || limitPrice <= 0)) {
    throw new OrderValidationError("A positive limit price is required for stop-limit orders.", "INVALID_LIMIT_PRICE");
  }
  if (!["DAY", "IOC"].includes(validity)) throw new OrderValidationError("Validity must be DAY or IOC.", "INVALID_VALIDITY");
  if (!Number.isInteger(disclosedQuantity) || disclosedQuantity < 0 || disclosedQuantity > quantity) throw new OrderValidationError("Disclosed quantity must be a non-negative integer no greater than order quantity.", "INVALID_DISCLOSED_QUANTITY");
  if (instrumentId.length > 64 || /[\r\n\0]/.test(instrumentId)) throw new OrderValidationError("Invalid broker instrument identifier.", "INVALID_INSTRUMENT_ID");
  if (deviceId.length > 98 || /[\r\n\0]/.test(deviceId)) throw new OrderValidationError("Invalid device identifier.", "INVALID_DEVICE_ID");
  if (!clientRequestId || clientRequestId.length > 128 || /[\r\n\0]/.test(clientRequestId)) {
    throw new OrderValidationError("clientRequestId is required for idempotency.", "INVALID_CLIENT_REQUEST_ID");
  }

  return {
    symbol,
    brokerSymbol,
    exchange,
    product,
    side,
    orderType,
    quantity,
    ...(lotSize === null ? {} : { lotSize }),
    limitPrice,
    triggerPrice,
    clientRequestId,
    instrumentId,
    validity,
    disclosedQuantity,
    marketProtectionPercent,
    deviceId,
  };
}
