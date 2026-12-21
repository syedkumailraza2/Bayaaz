import type { Metadata } from "next";
import Link from "next/link";
import { notFound, permanentRedirect } from "next/navigation";
import PageShell from "@/components/PageShell";
import ReferencePlayer from "@/components/ReferencePlayer";
import KalaamActions from "@/components/KalaamActions";
import TeleprompterButton from "@/components/Teleprompter";
import Breadcrumbs from "@/components/Breadcrumbs";
import KalaamList from "@/components/KalaamList";
import { alternateTitles, relatedKalaams } from "@/lib/kalaamSeo";
import {
  CATEGORY_INFO,
  getKalaam,
  getKalaamIndex,
  idFromSlug,
  isArabicScript,
  joinNames,
  kalaamPath,
  kalaamSlug,
  type Kalaam,
  type PersonLink,
  youtubeId,
} from "@/lib/api";
import { breadcrumbJsonLd, siteName, siteUrl } from "@/lib/seo";

export const revalidate = 3600; // keep in sync with REVALIDATE_SECONDS in lib/api

type Props = { params: Promise<{ slug: string }> };

export async function generateStaticParams() {
  const index = await getKalaamIndex();
  return index.map((k) => ({ slug: kalaamSlug(k) }));
}

async function load(slug: string): Promise<Kalaam | null> {
  const id = idFromSlug(slug);
  if (!id) return null;
  return getKalaam(id);
}

const shayarNames = (k: Kalaam) => joinNames(k.shayars) || k.poet || "";

function excerpt(k: Kalaam): string {
  const lines = k.content.flatMap((s) => s.lines).slice(0, 2).join(" / ");
  const label = CATEGORY_INFO[k.category]?.label ?? "Kalaam";
  const reciters = joinNames(k.reciters);
  const by = [
    reciters ? ` recited by ${reciters}` : "",
    shayarNames(k) ? `, written by ${shayarNames(k)}` : "",
  ].join("").replace(/^, /, " ");
  return `${label} lyrics${by}: ${lines}`.slice(0, 160);
}

function PeopleLinks({ people, category }: { people: PersonLink[]; category: string }) {
  return (
    <>
      {people.map((p, i) => (
        <span key={p.slug}>
          {i > 0 ? (i === people.length - 1 ? " and " : ", ") : null}
          <Link
            href={`/${category}/${p.slug}`}
            className="underline underline-offset-4 hover:text-primary"
          >
            {p.name}
          </Link>
        </span>
      ))}
    </>
  );
}

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { slug } = await params;
  const k = await load(slug);
  if (!k) return { title: "Kalaam not found", robots: { index: false } };
  const label = CATEGORY_INFO[k.category]?.label ?? "Kalaam";
  // "Title — Reciter Nauha Lyrics" (the layout adds " — BAYAAZ").
  const reciter = k.reciters?.[0]?.name;
  const title = `${k.title} — ${reciter ? `${reciter} ` : ""}${label} Lyrics`;
  const description = excerpt(k);
  const path = kalaamPath(k);
  return {
    title,
    description,
    keywords: [
      k.title,
      `${k.title} lyrics`,
      ...alternateTitles(k).map((t) => `${t} lyrics`),
      `${label} lyrics`,
      ...(k.reciters ?? []).map((p) => p.name),
      ...(k.shayars ?? []).map((p) => p.name),
      k.poet ?? "",
      ...(k.tags ?? []),
    ].filter(Boolean),
    alternates: { canonical: path },
    openGraph: { title, description, url: path, type: "article" },
    twitter: { card: "summary", title, description },
  };
}

export default async function KalaamPage({ params }: Props) {
  const { slug } = await params;
  const k = await load(slug);
  if (!k) notFound();

  // Title changed since the link was made → send to the canonical slug.
  const canonical = kalaamSlug(k);
  if (decodeURIComponent(slug) !== canonical) permanentRedirect(`/kalaam/${canonical}`);

  const info = CATEGORY_INFO[k.category];
  const allText = k.content.flatMap((s) => s.lines).join(" ");
  const arabic = isArabicScript(allText);
  const path = kalaamPath(k);
  // Breadcrumb goes through the first reciter (or shayar) so visitors can
  // step back to that person's list.
  const crumbPerson = k.reciters?.[0] ?? k.shayars?.[0] ?? null;
  const alsoKnown = alternateTitles(k);
  const related = relatedKalaams(k, await getKalaamIndex());
  // YouTube recitation (the link may be in url or, for a stored copy, sourceUrl).
  const ytId = youtubeId(k.referenceAudio?.url) ?? youtubeId(k.referenceAudio?.sourceUrl);
  const videoJsonLd = ytId
    ? {
        "@context": "https://schema.org",
        "@type": "VideoObject",
        name: `${k.title}${crumbPerson ? ` — ${crumbPerson.name}` : ""}`,
        description: excerpt(k),
        thumbnailUrl: [`https://i.ytimg.com/vi/${ytId}/hqdefault.jpg`],
        uploadDate: k.createdAt,
        embedUrl: `https://www.youtube.com/embed/${ytId}`,
        contentUrl: `https://www.youtube.com/watch?v=${ytId}`,
      }
    : null;

  const jsonLd = {
    "@context": "https://schema.org",
    "@type": "CreativeWork",
    name: k.title,
    genre: info?.label,
    inLanguage: arabic ? "ur" : "ur-Latn",
    url: `${siteUrl}${path}`,
    datePublished: k.createdAt,
    dateModified: k.updatedAt,
    ...(k.shayars?.length
      ? { author: k.shayars.map((p) => ({ "@type": "Person", name: p.name, url: `${siteUrl}/${k.category}/${p.slug}` })) }
      : k.poet
        ? { author: { "@type": "Person", name: k.poet } }
        : {}),
    ...(k.reciters?.length
      ? { contributor: k.reciters.map((p) => ({ "@type": "Person", name: p.name, url: `${siteUrl}/${k.category}/${p.slug}` })) }
      : {}),
    ...(alsoKnown.length ? { alternateName: alsoKnown } : {}),
    keywords: (k.tags ?? []).join(", ") || undefined,
    text: k.content.map((s) => s.lines.join("\n")).join("\n\n"),
    publisher: { "@type": "Organization", name: siteName, url: siteUrl },
  };

  return (
    <PageShell
      eyebrow={info?.label ?? "Kalaam"}
      title={
        k.title
      }
      subtitle={
        <span className="flex flex-wrap items-center gap-x-5 gap-y-1">
          {k.reciters?.length ? (
            <span>
              <span className="text-outline">{info?.reciter ?? "Reciter"}: </span>
              <PeopleLinks people={k.reciters} category={k.category} />
            </span>
          ) : null}
          {k.shayars?.length ? (
            <span>
              <span className="text-outline">Shayar: </span>
              <PeopleLinks people={k.shayars} category={k.category} />
            </span>
          ) : k.poet ? (
            <span>
              <span className="text-outline">Shayar: </span>
              {k.poet}
            </span>
          ) : null}
          {k.year ? (
            <span>
              <span className="text-outline">Year: </span>{k.year}
            </span>
          ) : null}
        </span>
      }
    >
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: JSON.stringify(jsonLd) }}
      />
      {videoJsonLd ? (
        <script
          type="application/ld+json"
          dangerouslySetInnerHTML={{ __html: JSON.stringify(videoJsonLd) }}
        />
      ) : null}
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{
          __html: JSON.stringify(
            breadcrumbJsonLd([
              { name: "Home", path: "/" },
              { name: `${info?.label ?? "Kalaam"} lyrics`, path: `/${k.category}` },
              ...(crumbPerson
                ? [{ name: crumbPerson.name, path: `/${k.category}/${crumbPerson.slug}` }]
                : []),
              { name: k.title, path },
            ]),
          ),
        }}
      />

      <Breadcrumbs
        items={[
          { name: "Home", href: "/" },
          { name: info?.label ?? "Kalaams", href: `/${k.category}` },
          ...(crumbPerson
            ? [{ name: crumbPerson.name, href: `/${k.category}/${crumbPerson.slug}` }]
            : []),
          { name: k.title },
        ]}
      />

      <div className="mb-8">
        <KalaamActions kalaam={k} path={path} />
        <TeleprompterButton
          kalaamId={k._id}
          className="mt-4"
          title={k.title}
          subtitle={[joinNames(k.reciters), shayarNames(k)].filter(Boolean).join(" · ")}
          content={k.content}
          contentUrdu={k.contentUrdu}
          contentHindi={k.contentHindi}
        />
      </div>

      {alsoKnown.length ? (
        <div className="mb-8 max-w-[65ch] text-on-surface-variant leading-relaxed">
          <p className="mt-2 text-sm text-outline">
            Also searched as: {alsoKnown.map((t, i) => (
              <span key={t}>
                {i > 0 ? " · " : null}
                <span className="text-on-surface-variant">{t}</span>
              </span>
            ))}
          </p>
        </div>
      ) : null}

      {k.referenceAudio?.url ? (
        <ReferencePlayer media={k.referenceAudio} title={k.title} />
      ) : null}

      <article
        lang={arabic ? "ur" : "ur-Latn"}
        dir={arabic ? "rtl" : "ltr"}
        className={`space-y-8 ${arabic ? "font-urdu text-2xl leading-[2.2]" : "text-lg md:text-xl leading-relaxed"}`}
      >
        {k.content.map((s) => (
          <section key={s.stanzaNumber} aria-label={`Stanza ${s.stanzaNumber}`}>
            <p className="text-on-surface">
              {s.lines.map((line, i) => (
                <span key={i} className="block">
                  {line}
                </span>
              ))}
            </p>
          </section>
        ))}
      </article>

      {k.contentUrdu?.length && !arabic ? (
        <ScriptLyrics heading={`${k.title} — Urdu lyrics`} lang="ur" dir="rtl" stanzas={k.contentUrdu} />
      ) : null}
      {k.contentHindi?.length ? (
        <ScriptLyrics heading={`${k.title} — Hindi lyrics`} lang="hi" dir="ltr" stanzas={k.contentHindi} />
      ) : null}

      {k.tags && k.tags.length > 0 ? (
        <ul className="mt-10 flex flex-wrap gap-2" aria-label="Tags">
          {k.tags.map((t) => (
            <li key={t} className="px-3 py-1 rounded-full bg-surface-container text-sm text-on-surface-variant">
              {t}
            </li>
          ))}
        </ul>
      ) : null}

      {related.byPerson.length && related.person ? (
        <section className="mt-14" aria-labelledby="more-by">
          <h2 id="more-by" className="text-2xl font-bold text-primary mb-4">
            More by{" "}
            <Link href={`/${k.category}/${related.person.slug}`} className="underline underline-offset-4">
              {related.person.name}
            </Link>
          </h2>
          <KalaamList items={related.byPerson} showCategory />
        </section>
      ) : null}
      {related.similar.length ? (
        <section className="mt-12" aria-labelledby="more-like">
          <h2 id="more-like" className="text-2xl font-bold text-primary mb-4">
            More {(info?.plural ?? "kalaams").toLowerCase()} like this
          </h2>
          <KalaamList items={related.similar} />
          <p className="mt-4">
            <Link href={`/${k.category}`} className="font-semibold text-primary underline underline-offset-4">
              All {info?.label.toLowerCase() ?? "kalaam"} lyrics
            </Link>
          </p>
        </section>
      ) : null}

      <div className="mt-14 rounded-2xl bg-primary text-on-primary p-6 md:p-8">
        <p className="text-xl font-bold">Recite this kalaam in BAYAAZ</p>
        <p className="mt-2 text-on-primary/80">
          Distraction-free reading, offline access, and synced majlis
          sessions where everyone follows the same line.
        </p>
        <Link
          href="/#get-started"
          className="mt-5 inline-block bg-white text-primary px-5 py-2.5 rounded-lg font-semibold"
        >
          Get the app
        </Link>
      </div>
    </PageShell>
  );
}

/** The lyrics again in another script (Urdu / Hindi), under its own heading. */
function ScriptLyrics({
  heading,
  lang,
  dir,
  stanzas,
}: {
  heading: string;
  lang: string;
  dir: "rtl" | "ltr";
  stanzas: { stanzaNumber: number; lines: string[] }[];
}) {
  return (
    <section className="mt-14" aria-label={heading}>
      <h2 className="text-2xl font-bold text-primary mb-6">{heading}</h2>
      <div
        lang={lang}
        dir={dir}
        className={`space-y-8 ${dir === "rtl" ? "font-urdu text-2xl leading-[2.2]" : "text-lg md:text-xl leading-relaxed"}`}
      >
        {stanzas.map((s) => (
          <p key={s.stanzaNumber} className="text-on-surface">
            {s.lines.map((line, i) => (
              <span key={i} className="block">
                {line}
              </span>
            ))}
          </p>
        ))}
      </div>
    </section>
  );
}
