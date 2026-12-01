import { mkdir, writeFile } from "node:fs/promises";
import { fetchMarket } from "../chain/market.ts";

const snapshot = await fetchMarket(12);
await mkdir("data", { recursive: true });
const filename = `data/phoenix-sol-${snapshot.capturedAt.slice(0, 10)}.json`;
await writeFile(filename, `${JSON.stringify(snapshot, null, 2)}\n`);
console.log(filename, snapshot.market.slot, snapshot.market.mark, snapshot.market.nativeSolCap);
