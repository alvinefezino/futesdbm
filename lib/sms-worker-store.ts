import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type {
  SmsBroadcast,
  SmsContact,
  SmsWorkerClaim,
  SmsWorkerStore,
} from "@/lib/sms-worker";

export function createSmsWorkerStore(client: SupabaseClient): SmsWorkerStore {
  return {
    async claim(workerId, allowLive, leaseSeconds) {
      const { data, error } = await client.rpc("claim_sms_recipient", {
        p_worker_id: workerId,
        p_allow_live: allowLive,
        p_lease_seconds: leaseSeconds,
      });
      if (error) throw new Error(`SMS claim failed: ${error.message}`);
      return (data?.[0] as SmsWorkerClaim | undefined) ?? null;
    },
    async getBroadcast(id) {
      const { data, error } = await client.from("sms_broadcasts")
        .select("mode,sender_id,audience")
        .eq("id", id)
        .single();
      if (error || !data) throw new Error(`SMS broadcast lookup failed: ${error?.message ?? "not found"}`);
      return data as SmsBroadcast;
    },
    async getContact(id) {
      const { data, error } = await client.from("stakeholders")
        .select("phone,active,opted_out,sms_opted_out,sms_consent_status")
        .eq("id", id)
        .maybeSingle();
      if (error) throw new Error(`SMS eligibility lookup failed: ${error.message}`);
      return data as SmsContact | null;
    },
    async releaseClaim(id, token) {
      const { data, error } = await client.rpc("release_sms_recipient_claim", {
        p_log_id: id,
        p_claim_token: token,
      });
      if (error) throw new Error(`SMS claim release failed: ${error.message}`);
      return data === true;
    },
    async beginSend(id, token, clientReference, sendsPerMinute, maxConcurrent, leaseSeconds) {
      const { data, error } = await client.rpc("begin_sms_send", {
        p_log_id: id,
        p_claim_token: token,
        p_client_reference: clientReference,
        p_sends_per_minute: sendsPerMinute,
        p_max_concurrent: maxConcurrent,
        p_send_lease_seconds: leaseSeconds,
      });
      if (error) throw new Error(`SMS send slot request failed: ${error.message}`);
      const result = data?.[0];
      return {
        started: result?.started === true,
        waitMs: Number(result?.wait_ms ?? 0),
        errorCode: result?.error_code ?? null,
      };
    },
    async finish(id, token, status, result = {}) {
      const { data, error } = await client.rpc("finish_sms_recipient", {
        p_log_id: id,
        p_claim_token: token,
        p_status: status,
        p_provider_status: result.providerStatus ?? null,
        p_error_code: result.errorCode ?? null,
        p_error_message: result.errorMessage ?? null,
        p_backoff_seconds: result.backoffSeconds ?? 0,
      });
      if (error) throw new Error(`SMS outcome persistence failed: ${error.message}`);
      return data === true;
    },
  };
}
