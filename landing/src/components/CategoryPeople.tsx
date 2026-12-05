import PeopleDirectory from "@/components/PeopleDirectory";
import { CATEGORY_INFO, type Category, type PersonSummary } from "@/lib/api";

/**
 * The body of a category page: everyone who recited or wrote kalaams in it.
 * Shared by the public /[category] page and the signed-in Explore tab.
 */
export default function CategoryPeople({
  category,
  people,
  kalaamCount,
}: {
  category: Category;
  people: PersonSummary[];
  kalaamCount: number;
}) {
  const info = CATEGORY_INFO[category];
  const unit: [string, string] = [info.label.toLowerCase(), info.plural.toLowerCase()];

  if (people.length === 0) {
    return (
      <p className="text-on-surface-variant">
        {kalaamCount === 0
          ? `No ${info.plural.toLowerCase()} here yet — check back soon.`
          : `${info.reciters} and shayars for these ${info.plural.toLowerCase()} are being added — check back soon.`}
      </p>
    );
  }

  return (
    <>
      <h2 className="text-xl font-bold text-primary mb-1">{`${info.reciters} & Shayars`}</h2>
      <p className="text-sm text-outline mb-5">
        Choose a {info.reciter.toLowerCase()} or shayar to see their {info.plural.toLowerCase()}.
      </p>
      {/* key: reset the name filter when switching categories */}
      <PeopleDirectory
        key={category}
        category={category}
        people={people}
        reciterLabel={info.reciter}
        unit={unit}
      />
    </>
  );
}
