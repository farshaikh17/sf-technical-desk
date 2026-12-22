/** Site check: flood warnings, planning designations and district figures for one postcode. */
import Link from "next/link";
import { fmtWhen } from "@/components/format";
import { Banner, Chip, ExtLink, FieldValue } from "@/components/opportunities/ui";
import { BackLink, one, type SearchParams } from "@/components/ui";
import { fieldsShown } from "@/core/opportunities/module";
import { moduleDef } from "@/core/opportunities/modules";
import { siteReport } from "@/services/opportunities/site";
import { UsageLimitError } from "@/services/opportunities/usage";
import { getCtx } from "@/services/request";
import { ProviderError } from "@/sources/opportunities/types";

export const dynamic = "force-dynamic";

const FACTS = ["population", "populationGrowth", "medianPay", "businessDensity", "competitors", "designFirms"];

export default async function SiteCheckPage({ searchParams }: { searchParams: SearchParams }) {
  const sp = await searchParams;
  const ctx = await getCtx();
  const postcode = (one(sp.postcode) ?? "").trim().slice(0, 12);
  let report: Awaited<ReturnType<typeof siteReport>> | null = null;
  let error: string | null = null;
  if (postcode) {
    try {
      report = await siteReport(ctx, postcode);
    } catch (e) {
      error = e instanceof ProviderError || e instanceof UsageLimitError ? e.message : "The postcode service didn't answer. Please try again in a moment.";
    }
  }
  const def = moduleDef("expansion");
  const site = report?.site;
  const district = report?.district;
  return (
    <>
      <BackLink href="/opportunities/expansion">Compare areas</BackLink>
      <h1>Site check</h1>
      <p className="intro">Enter a site&apos;s postcode to see what public registers say about it before you visit or price.</p>
      <form className="op-panel op-inline-form" method="get">
        <label>
          Postcode
          <input name="postcode" defaultValue={site?.postcode ?? postcode} required maxLength={12} autoComplete="postal-code" placeholder="e.g. LS1 1UR" aria-describedby={error ? "pc-error" : undefined} />
        </label>
        <button type="submit" className="primary">
          Check
        </button>
      </form>
      {error && (
        <p id="pc-error" className="flash error" role="alert" style={{ marginTop: "var(--space-3)" }}>
          {error}
        </p>
      )}
      {site && (
        <>
          <div className="op-head" style={{ marginTop: "var(--space-4)" }}>
            <div>
              <h2 style={{ margin: 0 }}>{site.postcode}</h2>
              <span className="muted">{[site.ward, site.district, site.region, site.country].filter(Boolean).join(" · ")}</span>
            </div>
            <ExtLink href={`https://www.openstreetmap.org/?mlat=${site.lat}&mlon=${site.lng}#map=16/${site.lat}/${site.lng}`}>Open map</ExtLink>
          </div>
          {site.gaps.length > 0 && (
            <Banner tone="warn" title="Not everything could be checked">
              <ul>
                {site.gaps.map((g) => (
                  <li key={g}>{g}</li>
                ))}
              </ul>
            </Banner>
          )}
          <div className="op-two">
            {site.designations && (
              <section className="op-panel" aria-labelledby="des-h">
                <h2 id="des-h">Planning and environment</h2>
                {site.designations.length ? (
                  <ul className="plain">
                    {site.designations.map((d) => (
                      <li key={d.id}>
                        <strong>{d.label}</strong>
                        <div>{d.names.slice(0, 4).join("; ")}</div>
                        <div className="muted small">{d.why}</div>
                        <div className="small">
                          <ExtLink href={d.url}>Register entry</ExtLink>
                        </div>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p>No designation is published for this point.</p>
                )}
              </section>
            )}
            {site.floods && (
              <section className="op-panel" aria-labelledby="flood-h">
                <h2 id="flood-h">Flood warnings within 5 km</h2>
                {site.floods.length ? (
                  <ul className="plain">
                    {site.floods.map((f) => (
                      <li key={`${f.area}${f.raised}`}>
                        <Chip tone="warn">{f.severity}</Chip> {f.area}
                        {f.raised && <div className="muted small">Raised {fmtWhen(f.raised)}</div>}
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p>None in force at {fmtWhen(site.checkedAt)}.</p>
                )}
              </section>
            )}
            {district && (
              <section className="op-panel" aria-labelledby="dist-h">
                <h2 id="dist-h">{district.title} district</h2>
                <dl className="kv op-kv-even">
                  {fieldsShown(def, district)
                    .filter((k) => FACTS.includes(k))
                    .map((k) => (
                      <div key={k} style={{ display: "contents" }}>
                        <dt>{def.fieldLabels[k]}</dt>
                        <dd>
                          <FieldValue def={def} k={k} field={district.fields[k]} />
                          {district.fields[k]?.meta?.period && <div className="muted small">{district.fields[k].meta!.period}</div>}
                        </dd>
                      </div>
                    ))}
                </dl>
              </section>
            )}
          </div>
          <p className="muted small">
            This looks at the centre of the postcode, not your site&apos;s boundary. Some councils haven&apos;t published all their designations, so nothing shown is not proof that nothing applies: check with the local planning authority. Sources: postcodes.io, Environment Agency, planning.data.gov.uk and the Office for National Statistics, under the Open Government Licence. <Link href="/opportunities/sources">All sources</Link>
          </p>
        </>
      )}
    </>
  );
}
