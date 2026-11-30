import type { NextRequest } from "next/server";
import { handleTrainElevationGet } from "@/lib/elevation/handler";

// Fits safely within Vercel Hobby 300s max serverless execution duration while covering 150s COP90 profile deadline.
export const maxDuration = 180;

export async function GET(
  request: NextRequest,
  context: RouteContext<"/api/trains/[number]/elevation">
) {
  const { number } = await context.params;
  return handleTrainElevationGet(request, number);
}
