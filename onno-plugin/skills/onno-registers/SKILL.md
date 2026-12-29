---
name: onno-registers
description: >-
  Create or query onno-framework accumulation and information registers. Use when modeling balances,
  turnovers, stock, cash, loyalty points, logged hours, revenue, prices by date, exchange rates,
  employee rates, supplier lead times, register dimensions/resources, balance-vs-turnover choice,
  register repository queries, information register slice last/first reads, or register UI/report
  views.
---

# onno Registers

Registers answer questions that documents create: "what is the balance now?", "what happened during
the period?", or "what fact was effective on this date?"

## Pick The Register Type

| Need | Register |
| --- | --- |
| current quantity/money balance | `@AccumulationRegister(type = BALANCE)` |
| period totals/activity | `@AccumulationRegister(type = TURNOVER)` |
| facts over time by dimensions | `@InformationRegister` |

Use `@Dimension` for the keys you group/filter by. Use `@Resource` for numeric values that
accumulate or are stored as facts. An `@Enumeration` enum is a supported dimension: accumulation
register posting and totals store its stable UUID, while typed filters and reads use the enum
constant.

BALANCE resources reject negative totals during posting unless the register explicitly declares
`allowNegative = true`. Use `postingOrder = CHRONOLOGICAL` when backdated post/unpost must preserve
order-dependent historical balances, not only the current total. On such a register add
`@Dimension(sequenceKey = true)` to the dimension costed independently (usually the product), so a
backdated change replays only the documents it can affect; see `onno-posting` for the promise it makes.

## Read The Examples

Read [references/examples.md](references/examples.md) when writing code. It includes:

- stock balance register
- sales turnover register
- price information register
- register queries and tuple filters
- typed `Ref<T>`/enum filters and reconstruction
- negative-balance and chronological-order policy
- authenticated accumulation REST verification and the absence of a generic information-register
  REST surface
- UI view hints for registers

Posting examples live in `onno-posting`.
