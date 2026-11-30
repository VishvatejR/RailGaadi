import type { NextRequest } from "next/server";
import { handleTrainLiveGet } from "@/lib/railradar/live-handler";

export async function GET(
  request: NextRequest,
  context: RouteContext<"/api/trains/[number]/live">
) {
  const { number } = await context.params;
  return handleTrainLiveGet(request, decodeURIComponent(number));
}
