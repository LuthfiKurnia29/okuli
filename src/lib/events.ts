import { EventEmitter } from "node:events";

export interface StockUpdateEvent {
  type: "STOCK_UPDATED" | "LOW_STOCK_ALERT";
  branchId: string;
  productId: string;
  qtyOnHand: number;
  movementType: string;
  timestamp: string;
}

declare global {
  var __okuliEventBus: EventEmitter | undefined;
}

function getEventBus(): EventEmitter {
  if (!globalThis.__okuliEventBus) {
    const emitter = new EventEmitter();
    emitter.setMaxListeners(100);
    globalThis.__okuliEventBus = emitter;
  }
  return globalThis.__okuliEventBus;
}

export function emitStockUpdate(event: StockUpdateEvent) {
  getEventBus().emit("stock", event);
}

export function subscribeStockUpdates(listener: (event: StockUpdateEvent) => void) {
  const bus = getEventBus();
  bus.on("stock", listener);
  return () => {
    bus.off("stock", listener);
  };
}
