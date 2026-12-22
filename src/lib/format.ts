export function formatIdr(amount: number): string {
  const sign = amount < 0 ? "-" : "";
  return `${sign}Rp ${Math.abs(Math.round(amount)).toLocaleString("id-ID")}`;
}

export function formatIdrCompact(amount: number): string {
  const sign = amount < 0 ? "-" : "";
  const abs = Math.abs(amount);
  if (abs >= 1_000_000_000) {
    return `${sign}Rp ${(abs / 1_000_000_000).toFixed(2).replace(".", ",")} M`;
  }
  if (abs >= 1_000_000) {
    return `${sign}Rp ${(abs / 1_000_000).toFixed(1).replace(".", ",")} jt`;
  }
  if (abs >= 1_000) {
    return `${sign}Rp ${Math.round(abs / 1_000)} rb`;
  }
  return formatIdr(amount);
}

export function formatWeightKg(kg: number): string {
  if (kg >= 1000 && kg % 100 === 0) {
    return `${(kg / 1000).toFixed(1).replace(".", ",")} ton (${kg.toLocaleString("id-ID")} kg)`;
  }
  return `${kg.toLocaleString("id-ID")} kg`;
}

export function formatSourceBadge(source: string): {
  label: string;
  tone: "live" | "deterministic" | "fallback" | "ai";
} {
  switch (source) {
    case "open_meteo_live":
      return { label: "Open-Meteo Live", tone: "live" };
    case "osrm_live":
      return { label: "OSRM Live", tone: "live" };
    case "postgres_sql":
      return { label: "PostgreSQL SQL", tone: "deterministic" };
    case "deterministic_domain":
      return { label: "Q10 Deterministik", tone: "deterministic" };
    case "gemini_3_5_flash_lite":
      return { label: "Gemini 3.5 Flash Lite", tone: "ai" };
    case "gemini_3_1_flash_lite":
      return { label: "Gemini 3.1 Flash Lite (Failover)", tone: "ai" };
    case "gpt_5_mini":
      return { label: "GPT-5 Mini (Failover)", tone: "ai" };
    case "corridor_weather_fallback":
      return { label: "Cache Cuaca Koridor", tone: "fallback" };
    case "corridor_route_fallback":
      return { label: "Cache Rute Koridor", tone: "fallback" };
    case "deterministic_synthesis_fallback":
      return { label: "Sintesis Deterministik", tone: "fallback" };
    default:
      return { label: source, tone: "deterministic" };
  }
}

export function formatBuyerTypeId(
  type: "pasar_induk" | "pabrik_olahan" | "cold_hub" | "horeca"
): string {
  switch (type) {
    case "pasar_induk":
      return "Pasar Induk";
    case "pabrik_olahan":
      return "Pabrik Olahan";
    case "cold_hub":
      return "Cold Storage Hub";
    case "horeca":
      return "HoReCa / Katering";
  }
}

export function formatHourLabel(hour: number): string {
  const whole = Math.floor(hour) % 24;
  const mins = Math.round((hour - Math.floor(hour)) * 60);
  return `${String(whole).padStart(2, "0")}:${String(mins).padStart(2, "0")} WIB`;
}
