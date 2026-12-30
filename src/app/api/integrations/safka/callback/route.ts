import { POST as handleSafkaConnectionCallback } from "@/app/api/integrations/local-dropshipping/safka/callback/route";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  return handleSafkaConnectionCallback(request);
}
