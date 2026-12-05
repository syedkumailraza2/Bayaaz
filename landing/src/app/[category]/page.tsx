import type { Metadata } from "next";
import { notFound } from "next/navigation";
import PageShell from "@/components/PageShell";
import CategoryPeople from "@/components/CategoryPeople";
import Breadcrumbs from "@/components/Breadcrumbs";
import {
  CATEGORIES,
  CATEGORY_INFO,
  getKalaamIndex,
  isCategory,
  peopleInCategory,
} from "@/lib/api";
import { breadcrumbJsonLd } from "@/lib/seo";

export const revalidate = 3600;
// Only the four categories exist; anything else is a 404.
export const dynamicParams = false;

type Props = { params: Promise<{ category: string }> };

export function generateStaticParams() {
  return CATEGORIES.map((category) => ({ category }));
}

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { category } = await params;
  if (!isCategory(category)) return {};
  const info = CATEGORY_INFO[category];
  const title = `${info.label} Lyrics — ${info.plural} by ${info.reciters} & Shayars`;
  return {
    title,
    description: info.intro,
    alternates: { canonical: `/${category}` },
    openGraph: { title, description: info.intro, url: `/${category}` },
  };
}

export default async function CategoryPage({ params }: Props) {
  const { category } = await params;
  if (!isCategory(category)) notFound();
  const info = CATEGORY_INFO[category];
  const index = await getKalaamIndex();
  const items = index
    .filter((k) => k.category === category)
    .sort((a, b) => a.title.localeCompare(b.title));
  const people = peopleInCategory(index, category);

  return (
    <PageShell eyebrow={`${items.length} ${info.plural}`} title={`${info.label} Lyrics`} subtitle={info.intro}>
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{
          __html: JSON.stringify(
            breadcrumbJsonLd([
              { name: "Home", path: "/" },
              { name: `${info.label} lyrics`, path: `/${category}` },
            ]),
          ),
        }}
      />

      <Breadcrumbs items={[{ name: "Home", href: "/" }, { name: info.label }]} />

      <CategoryPeople category={category} people={people} kalaamCount={items.length} />
    </PageShell>
  );
}
