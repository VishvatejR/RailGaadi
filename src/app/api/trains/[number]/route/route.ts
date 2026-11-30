import type { NextRequest } from "next/server";
import { handleTrainRouteGet } from "@/lib/railradar/route-handler";

export async function GET(
  request: NextRequest,
  context: RouteContext<"/api/trains/[number]/route">
) {
  const { number } = await context.params;
  return handleTrainRouteGet(request, decodeURIComponent(number));
}
