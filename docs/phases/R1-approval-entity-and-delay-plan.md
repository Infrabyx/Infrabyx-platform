# Plan: a level decided by one legal entity's officer, and a delayed approval in its approver's name

Requests: Operations Hub PR-OH-22 and PR-OH-24, both of 2 Dec 2026. The owner approved the plan in
advance on 24 Dec 2026 (R1-D-580), on the conditions of section 1, with a second reader before the
build. Spec: IPB-02 §02.4.2 and §02.4.6.1, IPB-02-10, IPB-02-13, IPB-07-07, IPB-07-15.

## 1. The owner's conditions

1. A level may name the legal entity whose officer decides it. The platform checks that itself and
   refuses a mismatch; it does not trust the product.
2. At most ten levels.
3. A product that names no entity works as today.
4. A delayed approval runs in the name of the person who approved it, with the timer recorded as the
   trigger.
5. At that moment the platform checks again that the person is active, still holds the role and is
   not the maker. If any check fails, the change stops and waits for a person. It never runs by
   itself later.
6. Both only tighten the rule, are additive, and are off until a product adopts them.

## 2. PR-OH-22: the entity of a level

**Interface.** `ApprovalLevelInput` and the stored `ApprovalLevel` gain `entityRef?: string`, the
reference `tenancy.function_assignment.entity_ref` holds (`^[A-Za-z0-9][A-Za-z0-9_.:-]{0,63}$`).

**At the request** (`levelsFor`), a level with `entityRef`:

- names only functions (`FN:…`) in `checkerRoles`: an ordinary role is not held for one entity;
- is refused in a platform context (functions are a tenant's);
- keeps every rule of today: level 1's roles are among the action's checker roles, and so on.

**At the decision** (`decide`) and in the list (`listCheckable`), by one shared rule:

- the checker is a `user` whose `tenancy.user` row is found (`principalUserId`) and active: never a
  service, an external person or an agent. A person with no such row is refused;
- the functions they hold are read from `tenancy.function_assignment` in the same transaction:
  active, and **for exactly that entity**. `FN:` roles in the caller's context are ignored at such a
  level, and so is `ctx.entityId`. A person who holds the function for the whole tenant, or for
  another entity, is refused (`IPB-UX-011`): the level asks for that entity's own officer. So a level
  that names a function not held per entity can never be decided (guide);
- the maker is compared by user id and by IdP subject, so one person under two ids is still refused;
- at level 1 the action's rule (roles and `checkerFunctions`, after the tenant's narrowing) is tested
  with the same functions. `listCheckable` caches that answer per action **and** entity.

**In the database**, a trigger on `tenancy.approval_decision` repeats the entity check for an
approval at a level that names one. An older version of the package, which ignores `entityRef`, is
then refused and cannot approve on a claimed function.

The ledger entry of the decision names the entity. One person decides once, and any rejection ends
the request, as today.

**Ten levels.** `APPROVAL_MAX_LEVELS` becomes 10, and so does the limit on a setting's
`checkerLevels`. The database checks widen to match: `levels` 1 to 10, a decision's `level` 1 to 10,
`required_checkers` 1 to 30.

**Who is told.** The engine gains `checkerPeopleNow(tx, request)`: the people who hold the open
level's functions for its entity, or null for a level without an entity. `ApprovalWorkflow` raises
the item to those people instead of to the role, so that another entity's officer is not asked to
decide what they may not. If nobody holds the function, the item goes to `ORG_ADMIN`. The notifier's
`requested` and `reminder` receive the people as a last, optional argument, and `approvalNotices`
(a product without `workflow`) uses them too.

## 3. PR-OH-24: a delayed approval in its approver's name

**Adoption.** `ActionPolicy` gains `runDelayedAs?: "approver"`. It needs the engine option
`approverNow: (tx, userId) => Promise<{ active, roles } | null>`, the person's status and roles
**now**; `register` refuses the option without it. The platform does not keep
`tenancy.membership.roles` in step with a product's identity provider, so it does not assume that it
is: a product reads its provider, or passes the exported `memberStatus` if it keeps the table in
step itself. Refused on the mandate action. A request made in a platform context keeps today's rule.

**Stored on the request**, so that a later change of the policy or an older process cannot loosen it:

- at creation, `run_delayed_as = 'approver'` when the request has a delay;
- at the completing approval, `approved_by` (the `tenancy.user` id of the person whose decision
  completed it, written by `decide` itself and never worked out from times), `approved_level`, and
  `approved_entity` (the level's entity, or else the context's entity at that moment).

For such a request `decide` tests an approving person against `approverNow` too, and refuses there.
So a product whose source is empty finds out at the approval, not after the delay.

**One guard for every way to run a request.** `execute`, `consumeIn` and the timer's path share it.
For a request with `run_delayed_as` or a stop, it accepts only a `user` with an active
`tenancy.user` row who is not the maker and who passes the rule of the last level. A trigger repeats
in the database that such a request is marked executed only by an active user who is not its maker.
An older process therefore cannot run it as the timer: it fails, and the checkers are told.

**`ApprovalsEngine.executeAsApprover(ctx, id, trigger)`** accepts only the timers' service principal
(`SVC_WORKFLOW`):

1. In one transaction in the service's context, lock the request; repeat what `execute` tests today
   (approved, not expired, delay over); then check the person: `tenancy.user` active and of type
   `user`, still a member, `approverNow` active, the rule of `approved_level` still met with the roles
   of now and the functions of now for `approved_entity`, and not the maker. A failed check writes the
   stop in this same transaction. A passed one writes the ledger entry `approvals.request.recheck`.
2. Build the person's context from those answers, never from a stored token: tenant, person, roles,
   functions, `entityId` = `approved_entity`. An optional `approverScope` on the policy may add
   `unitIds`, `branchId`, `branchIds` and `allBranches`, and nothing else: those keys are picked, all
   others are dropped. The product answers for them, as it does at sign-in.
3. Open a transaction in that context, lock the request and, `for share`, the user, membership and
   assignment rows; repeat every check; run the executor. The ledger entry
   `approvals.request.execute` is in the person's name and names the trigger
   (`{ kind: "timer", ref: "sca_…" }`) and the service that fired it. A check that fails here rolls
   back and writes the stop in a transaction of its own. (If that write is itself lost, the next
   attempt checks again: the one gap, recorded in the threat model.)

**When a check fails**, nothing runs. The engine writes `run_stopped_at` and `run_stop_reason`
(`approver_inactive`, `approver_role`, `approver_is_maker`, `approver_unknown`), once, with a ledger
entry `approvals.request.stop`, and tells its observers (`onStopped`). `ApprovalWorkflow` marks the
scheduled action failed, so that no timer exists any more, and raises an item to the checkers. From
then on `executeAsApprover` refuses the request even when the person is reinstated. The database lets
nobody clear the two columns.

**A person then decides.** The request stays approved. An eligible person runs it (`executeScheduled`
or `execute`) or it is cancelled (`cancelScheduled` or `cancel`, as today). Both scheduled methods
accept a stopped action, and both settle its row.

**A fault is not a failed check.** If the executor or the database fails, the timer tries again as
today (five attempts, each with all checks), then gives up and tells the checkers. Today a
`ConflictError` thrown by an executor is taken for "already done": the action stays scheduled and
nobody is told. That defect is fixed for every action: the timer reads the request again and settles
only if it is no longer waiting.

## 4. Data and migration

`tenancy` 0046 (wider checks) and 0047 (the rest), expand-only:

- `approval_request.levels`, `approval_request.required_checkers`, `approval_decision.level`: wider
  checks, `not valid` then validated, as 0040;
- on `approval_request`: `run_delayed_as`, `approved_by`, `approved_level`, `approved_entity`,
  `run_stopped_at`, `run_stop_reason`, all nullable, each written once (trigger);
- the two triggers of sections 2 and 3. Neither touches a row without an entity or a run mode.

No `workflow` migration: `scheduled_action.state` already has `failed`. A product runs both before the
new version starts, and names an entity or the option only when every process runs the new version.

## 5. Tests

- **Maker** refused at an entity level and at execution, under either of their ids (IPB-SEC-007).
- **Entity level:** the entity's officer decides. Refused: another entity's officer, a tenant-wide
  holder, a revoked holder, a disabled person, a context that claims `FN:` or sets `entityId`, a
  service, an agent, a person without a user row. `listCheckable` agrees in each case, also with two
  entities on one action. The database refuses a direct insert of the same decisions.
- **Ten levels** pass and eleven are refused, in the engine, the settings lint and the database.
- **No entity, no option:** the existing suites, unchanged.
- **Approver's run:** the executor sees the person's context and row security; the ledger names the
  person and the timer; the scope callback cannot set the tenant, the roles, a platform scope, a
  break-glass or an elevation.
- **Failed checks:** disabled, no longer a member, role gone in `approverNow` only, function revoked
  or held for another entity: nothing runs, one stop, one item, and no run after reinstatement.
- **After a stop:** a service is refused by `execute`, `consumeIn` and the database, also with the
  option removed from the policy; so are the maker and an ineligible person; an eligible person runs
  it through `executeScheduled`, or cancels it, and the scheduled action is settled.
- **Races:** two checkers who commit in the other order (`approved_by` is the one who completed it); a
  role removed between the two transactions.
- **Faults:** an executor's `ConflictError` retries and then tells the checkers.

## 6. Threat model, rollback, exit gate

- Threat model: a new section for both (a product claims an entity or a function; the timer borrows a
  person's authority; a stopped request revived; an older process beside a new one).
- Rollback: a product removes `entityRef` or `runDelayedAs`. The columns and wider checks stay and are
  harmless.
- Exit gate: IPB-09 required checks, the tests above, changesets for `contracts`, `tenancy`,
  `workflow`, `notify` and `config` (minors), product guide, STATUS, decisions R1-D-582 and R1-D-583.
- The second reader's report (24 Dec 2026) found thirteen points. Sections 2 to 5 now answer each of
  them: the run mode, the approver and the stop are stored and guarded in the database; every way to
  run a request shares one guard; and the person's roles come from a source the product must name,
  because the platform's own table is not kept in step for it.
