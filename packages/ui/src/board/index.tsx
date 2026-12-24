// @infrabyx/ui/board (Operations Hub PR-OH-29; R1-D-606): records as cards in a column per stage, for
// leads, tickets or projects. Every move is an ordinary form post from the card's own "Move" menu,
// which works with a keyboard, by touch and without script (IPB-06 SC 2.1.1, 2.5.7). Dragging is an
// addition to the menu and posts the same form. On a phone the stages follow one another.
import type { ReactNode } from "react";
import { Button } from "../components/forms.js";
import { messages, type Messages } from "../i18n/messages.js";
import { StageBoardView } from "./board-view.js";

export { StageBoardView };

const en = messages("en-IN");

export interface BoardStage {
  /** Posted as `to` (and as `from` by the cards that stand in it). */
  id: string;
  label: string;
  /** How many records the stage holds, when the page shows only some; by default its cards. */
  count?: number;
  /** One short line under the heading, for example a formatted total. */
  summary?: ReactNode;
  /** Where the rest of the stage is listed. */
  more?: { href: string; label: string };
}

export interface BoardCard {
  id: string;
  /** The id of its stage. */
  stage: string;
  /** Its name, also read with its "Move" menu, so that each menu has a name of its own. */
  title: string;
  href?: string;
  /** Lines under the title. */
  children?: ReactNode;
  /** The stages this person may move it to; by default every other one. The server checks again. */
  moveTo?: readonly string[];
  /** Why it cannot be moved, shown in place of the menu. */
  fixedReason?: string;
  /** Posted as `version`, so that a move made on an old page can be refused. */
  version?: string | number;
}

export interface StageBoardProps {
  /** Prefix of the element ids: letters, digits, `-` and `_`. */
  id: string;
  /** The board's name, for example "Leads by stage". */
  label: string;
  /** Where a move is posted: `card`, `from`, `to`, and `version` and `csrf` when given. */
  action: string;
  csrfToken?: string;
  stages: readonly BoardStage[];
  cards: readonly BoardCard[];
  /** The level of the stage headings (default 2). */
  headingLevel?: 2 | 3 | 4;
  t?: Messages;
}

/**
 * The element id of a card. Answer a move with a redirect to the page at `#` and this id: the card
 * takes the focus, so a person using a keyboard or a screen reader goes on from where it now is.
 */
export const boardCardId = (boardId: string, cardId: string): string => `${boardId}-card-${cardId}`;

export function StageBoard({
  id,
  label,
  action,
  csrfToken,
  stages,
  cards,
  headingLevel = 2,
  t = en,
}: StageBoardProps) {
  const byId = new Map(stages.map((s) => [s.id, s]));
  if (byId.size !== stages.length) throw new Error(`StageBoard ${id}: two stages have one id`);
  for (const c of cards)
    if (!byId.has(c.stage))
      throw new Error(`StageBoard ${id}: card ${c.id} is in ${c.stage}, which is not a stage`);
  const Heading = `h${headingLevel}` as const;
  const stageId = (s: BoardStage) => `${id}-stage-${stages.indexOf(s) + 1}`;
  return (
    <StageBoardView id={id} label={label}>
      <ul className="ibx-board__jump" aria-label={t.t("ui.board.stages")}>
        {stages.map((s) => (
          <li key={s.id}>
            <a href={`#${stageId(s)}`}>{s.label}</a>
          </li>
        ))}
      </ul>
      <div className="ibx-board__stages">
        {stages.map((s) => {
          const own = cards.filter((c) => c.stage === s.id);
          const count = s.count ?? own.length;
          return (
            <section
              key={s.id}
              id={stageId(s)}
              className="ibx-board__stage"
              aria-labelledby={`${stageId(s)}-label`}
              data-ibx-stage={s.id}
              tabIndex={-1}
            >
              <Heading className="ibx-board__heading" id={`${stageId(s)}-label`}>
                {s.label}{" "}
                <span className="ibx-board__count">
                  <span aria-hidden="true">{count}</span>
                  <span className="ibx-visually-hidden">
                    {count === 1 ? t.t("ui.nav.count_one") : t.t("ui.nav.count", { count })}
                  </span>
                </span>
              </Heading>
              {s.summary !== undefined ? <p className="ibx-board__summary">{s.summary}</p> : null}
              {own.length ? (
                <ul className="ibx-board__cards">
                  {own.map((c) => (
                    <Card
                      key={c.id}
                      card={c}
                      boardId={id}
                      action={action}
                      csrfToken={csrfToken}
                      to={
                        c.fixedReason !== undefined
                          ? []
                          : stages.filter(
                              (x) => x.id !== c.stage && (c.moveTo?.includes(x.id) ?? true),
                            )
                      }
                      t={t}
                    />
                  ))}
                </ul>
              ) : (
                <p className="ibx-board__empty">{t.t("ui.board.empty")}</p>
              )}
              {s.more ? (
                <p className="ibx-board__more">
                  <a href={s.more.href}>{s.more.label}</a>
                </p>
              ) : null}
            </section>
          );
        })}
      </div>
    </StageBoardView>
  );
}

function Card({
  card: c,
  boardId,
  action,
  csrfToken,
  to,
  t,
}: {
  card: BoardCard;
  boardId: string;
  action: string;
  csrfToken: string | undefined;
  to: readonly BoardStage[];
  t: Messages;
}) {
  return (
    <li
      id={boardCardId(boardId, c.id)}
      className="ibx-board__card"
      data-ibx-card={c.id}
      draggable={to.length ? true : undefined}
      tabIndex={-1}
    >
      <p className="ibx-board__title">
        {c.href ? (
          <a href={c.href} draggable={false}>
            {c.title}
          </a>
        ) : (
          c.title
        )}
      </p>
      {c.children}
      {to.length ? (
        <details className="ibx-board__move" name={`${boardId}-move`}>
          <summary>
            {t.t("ui.board.move")}
            <span className="ibx-visually-hidden">{`: ${c.title}`}</span>
          </summary>
          <form method="post" action={action}>
            {csrfToken !== undefined ? <input type="hidden" name="csrf" value={csrfToken} /> : null}
            <input type="hidden" name="card" value={c.id} />
            <input type="hidden" name="from" value={c.stage} />
            {c.version !== undefined ? (
              <input type="hidden" name="version" value={c.version} />
            ) : null}
            {to.map((s) => (
              <Button key={s.id} type="submit" name="to" value={s.id} data-ibx-to={s.id} t={t}>
                {t.t("ui.board.move_to", { stage: s.label })}
              </Button>
            ))}
          </form>
        </details>
      ) : null}
      {c.fixedReason !== undefined ? <p className="ibx-board__fixed">{c.fixedReason}</p> : null}
    </li>
  );
}
