import type { NextRequest } from "next/server";
import { handleTrainDiscoveryGet } from "@/lib/discovery/handler";

export async function GET(
  request: NextRequest,
  context: RouteContext<"/api/trains/[number]/discovery">
) {
  const { number } = await context.params;
  return handleTrainDiscoveryGet(request, number);
}
