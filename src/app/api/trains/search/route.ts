import type { NextRequest } from "next/server";
import { handleTrainSearchGet } from "@/lib/railradar/handler";

export async function GET(request: NextRequest) {
  return handleTrainSearchGet(request);
}
