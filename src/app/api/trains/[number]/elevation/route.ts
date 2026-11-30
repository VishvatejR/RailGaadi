import type { NextRequest } from "next/server";
import { handleTrainElevationGet } from "@/lib/elevation/handler";

export async function GET(
  request: NextRequest,
  context: RouteContext<"/api/trains/[number]/elevation">
) {
  const { number } = await context.params;
  return handleTrainElevationGet(request, number);
}
