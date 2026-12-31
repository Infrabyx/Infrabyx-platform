// The client entry of the live search test pages: hydrates the server markup and plays the part of
// a router's `replace`: the URL changes in place, the server is asked, and the page re-renders.
import { useState } from "react";
import { hydrateRoot } from "react-dom/client";
import { FilterBarNavigate } from "../components/live-search-client.js";
import { FinderTestPage, ListTestPage } from "./live-search-page.js";
import { Ready } from "./ready.js";

const root = document.getElementById("root")!;
const live = root.dataset["live"] === "1";

function List() {
  const [search, setSearch] = useState(location.search);
  const go = async (href: string) => {
    history.replaceState(null, "", href);
    await fetch(`/rsc${href}`);
    setSearch(new URL(href, location.origin).search);
  };
  (window as unknown as { go: typeof go }).go = go;
  return (
    <>
      <ListTestPage search={search} />
      {live ? <FilterBarNavigate id="loans" navigate={(href) => void go(href)} /> : null}
    </>
  );
}

function Finder() {
  return <FinderTestPage search={location.search} />;
}

(window as unknown as { hydrated: Promise<void> }).hydrated = new Promise((resolve) => {
  hydrateRoot(
    root,
    <Ready done={resolve}>{location.pathname === "/settings" ? <Finder /> : <List />}</Ready>,
    {
      onRecoverableError: (e) => {
        (window as unknown as { hydrationErrors: string[] }).hydrationErrors ??= [];
        (window as unknown as { hydrationErrors: string[] }).hydrationErrors.push(String(e));
      },
    },
  );
});
