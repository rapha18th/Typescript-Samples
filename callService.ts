const API_BASE_URL = 'https://rairo-dash-chat-api.hf.space';

/**
 * The type definition for the briefing response from the server.
 * It includes both the memory summary and the raw KPI snapshot.
 */
interface BriefingResponse {
  memory_summary: string;
  kpi_snapshot: Record<string, any>; // Represents the JSON object for the KPIs
}

export const callService = {
  /**
   * Fetches a pre-call briefing containing both history and KPIs.
   */
  getCallBriefing: async (profileId: string): Promise<BriefingResponse> => {
    const response = await fetch(`${API_BASE_URL}/api/call-briefing`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ profile_id: profileId }),
    });

    if (!response.ok) {
      const errorData = await response.json().catch(() => ({ error: 'Network response was not ok' }));
      throw new Error(errorData.error || 'Failed to fetch call briefing');
    }

    return response.json();
  },

  /**
   * Logs the usage details of a completed call.
   */
  logCallUsage: async (profileId: string, durationSeconds: number, transcript: string): Promise<void> => {
    const response = await fetch(`${API_BASE_URL}/api/log-call-usage`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        profile_id: profileId,
        durationSeconds,
        transcript,
      }),
    });

    if (!response.ok) {
      console.error('Failed to log call usage.', await response.text());
    }
  },
};