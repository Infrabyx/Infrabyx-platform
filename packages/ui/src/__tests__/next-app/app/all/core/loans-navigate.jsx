"use client";
// How a product makes a `FilterBar` search as the person types: the navigation is a function, so it
// is passed here, in the product's own client component.
import { useRouter } from "next/navigation";
import { FilterBarNavigate } from "@infrabyx/ui";

export function LoansNavigate() {
  const router = useRouter();
  return (
    <FilterBarNavigate id="loans" navigate={(href) => router.replace(href, { scroll: false })} />
  );
}
