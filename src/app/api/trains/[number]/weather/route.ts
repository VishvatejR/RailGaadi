import type { NextRequest } from "next/server";
import { handleTrainWeatherGet } from "@/lib/weather/handler";

export async function GET(
  request: NextRequest,
  context: RouteContext<"/api/trains/[number]/weather">
) {
  const { number } = await context.params;
  return handleTrainWeatherGet(request, number);
}
