import type { CityRecords, Complaint, Registration } from "./types";

const SOCRATA = "https://data.seattle.gov/resource";
const REGISTRATION = "j2xh-c7vt"; // Rental Property Registration (RRIO)
const COMPLAINTS = "ez4a-iug7"; // SDCI Code Complaints and Violations

async function getJson<T>(url: string, ms = 10000): Promise<T> {
  const res = await fetch(url, {
    signal: AbortSignal.timeout(ms),
    headers: { "User-Agent": "BeforeYouSign/0.1 (hackathon demo)" },
  });
  if (!res.ok) throw new Error(`${res.status} ${res.statusText}`);
  return (await res.json()) as T;
}

interface CensusResult {
  result: {
    addressMatches: { matchedAddress: string; coordinates: { x: number; y: number } }[];
  };
}

export async function geocode(address: string) {
  const q = /seattle/i.test(address) ? address : `${address}, Seattle, WA`;
  const url = `https://geocoding.geo.census.gov/geocoder/locations/onelineaddress?address=${encodeURIComponent(q)}&benchmark=Public_AR_Current&format=json`;
  const data = await getJson<CensusResult>(url, 12000);
  const m = data.result.addressMatches[0];
  if (!m) return null;
  return { matchedAddress: m.matchedAddress, lat: m.coordinates.y, lon: m.coordinates.x };
}

// "1531 BELMONT AVE, SEATTLE, WA, 98122" -> "1531 BELMONT"
function addressKey(addr: string): string {
  const street = addr.split(",")[0].toUpperCase().trim();
  const parts = street.split(/\s+/);
  // number + first street word is robust to AVE/AV/E suffix variations
  return parts.slice(0, 2).join(" ").replace(/'/g, "''");
}

type Row = Record<string, string | { url?: string } | undefined>;
const s = (v: unknown) => (typeof v === "string" ? v : "");
const link = (v: unknown) =>
  v && typeof v === "object" && "url" in v ? String((v as { url?: string }).url ?? "") : "";

export async function lookupCityRecords(address: string): Promise<CityRecords> {
  const errors: string[] = [];
  let geocoded: CityRecords["geocoded"] = null;
  try {
    geocoded = await geocode(address);
    if (!geocoded) errors.push("Address could not be geocoded; matched records by street text only.");
  } catch (e) {
    errors.push(`Geocoder unavailable (${(e as Error).message}); matched by street text only.`);
  }

  const key = addressKey(geocoded?.matchedAddress ?? address);
  const where = encodeURIComponent(`upper(originaladdress1) like '${key} %'`);

  const regP = getJson<Row[]>(
    `${SOCRATA}/${REGISTRATION}.json?$where=${where}&$limit=10&$order=registereddate DESC`,
  );
  const compP = getJson<Row[]>(
    `${SOCRATA}/${COMPLAINTS}.json?$where=${where}&$limit=25&$order=opendate DESC`,
  );
  const twoYearsAgo = new Date(Date.now() - 730 * 864e5).toISOString().slice(0, 10);
  const nearbyP = geocoded
    ? getJson<{ count: string }[]>(
        `${SOCRATA}/${COMPLAINTS}.json?$select=count(*) as count&$where=${encodeURIComponent(
          `within_circle(location1, ${geocoded.lat}, ${geocoded.lon}, 150) AND opendate > '${twoYearsAgo}'`,
        )}`,
      )
    : Promise.resolve(null);

  const [reg, comp, nearby] = await Promise.allSettled([regP, compP, nearbyP]);

  let registrations: Registration[] = [];
  if (reg.status === "fulfilled") {
    registrations = reg.value.map((r) => ({
      propertyName: s(r.propertyname),
      address: s(r.originaladdress1),
      units: s(r.rentalhousingunits),
      status: s(r.statuscurrent),
      registeredDate: s(r.registereddate).slice(0, 10),
      expiresDate: s(r.expiresdate).slice(0, 10),
      url: link(r.link),
    }));
  } else errors.push(`Rental registration lookup failed: ${reg.reason}`);

  let complaints: Complaint[] = [];
  if (comp.status === "fulfilled") {
    complaints = comp.value.map((r) => ({
      recordNum: s(r.recordnum),
      type: s(r.recordtypedesc) || "Unspecified",
      status: s(r.statuscurrent),
      address: s(r.originaladdress1),
      openDate: s(r.opendate).slice(0, 10),
      description: s(r.description).slice(0, 400),
      url: link(r.link),
    }));
  } else errors.push(`Code complaint lookup failed: ${comp.reason}`);

  let nearbyComplaintCount: number | null = null;
  if (nearby.status === "fulfilled" && nearby.value) {
    nearbyComplaintCount = Number(nearby.value[0]?.count ?? 0);
  }

  return { geocoded, registrations, complaints, nearbyComplaintCount, errors };
}
