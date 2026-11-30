import type { NextRequest } from "next/server";
import { handleQuotaRuntimeVerifyPost } from "@/lib/quota-verify";

export async function POST(request: NextRequest) {
  return handleQuotaRuntimeVerifyPost(request);
}
