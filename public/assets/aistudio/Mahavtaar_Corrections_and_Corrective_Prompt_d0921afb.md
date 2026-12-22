# Mahavtaar Intelligent Case Manager — Corrections and Corrective Action Prompt

Compared documents:

1. `Mahavtaar_Intelligent_Case_Manager_Complete_Conversation.md` (the business decisions you made)
2. `Mahavtaar_Intelligent_Case_Manager_Master_Prompt_v2.md` (the spec)
3. `mahavtaar-case-manager-prototype.html` (the UI prototype)
4. The advice given so far (framework and AI Studio settings)

**Platform decision (confirmed by you): web application, React + TypeScript + Vite + Tailwind frontend, PHP 8.2 + MySQL backend on Hostinger, as in the v2 spec. The Android-first idea in the conversation record is ignored, and the earlier "choose React in AI Studio" advice stands.**

Rule used: **the conversation record holds your decisions, so it wins any conflict.**

---

## A. What is already consistent (no change needed)

- Exactly two roles; no Team Leader.
- Half-open ownership intervals `[assigned_at, released_at)`; payment owner by exact timestamp; never guess an owner.
- Employee collection = management-confirmed **Paid DAC** only; ECS and Special excluded and shown separately.
- Multiple payments per case, each attributed to the owner at that time.
- Full settlement is a separate management decision; Already Paid is locked; rollback never moves collection credit and is not a refund.
- POS counted from unique cases only; atomic bulk batches; preview and confirm before any allocation.
- Employee transfers need recipient acceptance (v2 default setting matches this).

---

## B. Corrections needed

### Critical

(C1, the Android platform question, is withdrawn: the platform is web.)

| ID | Issue | Conversation says | Currently | Fix |
|----|-------|-------------------|-----------|-----|
| C2 | **When the Paid/Unpaid decision arrives** | Management uploads the payment file *with* payment date, time, amount, type **and the Paid/Unpaid decision** | v2 imports payments as "Pending Review" and decides later in a workbench | Support both: if the file has a Decision column, store it at upload (decision maker = uploader, timestamp = upload time); if blank, status stays Pending Review. |
| C3 | **Case-level vs transaction-level Paid/Unpaid** | Transaction decisions are independent; **case-level** Paid/Unpaid on dashboards is mutually exclusive and comes from management's case-level settlement decision | v2 says decisions are transaction-level but does not define what dashboard "Paid cases" and "Unpaid cases" mean. The prototype mixes the two (one paid flag per case, one payment per case). | Define it explicitly: **Paid case = full settlement confirmed (Already Paid). Unpaid case = not settled.** Show a "Has partial payment" indicator, never count partial as Paid. Transaction Paid/Unpaid stays separate and drives only collection totals. |
| C4 | **Payment credit rules (your latest voice decisions)** | Credit goes to the executive whose allocation-to-release interval contains the payment date and time. Already paid with no owner at that time = Already Paid. Rollback payments follow the same interval rule, and their Paid decision also comes in the upload, shown separately. | v2 treats a payment with no owner as an attribution exception for review, and has no rollback-payment tagging | Add rules R1 to R5 in section E and in the prompt below. |

### Important

| ID | Issue | Conversation says | Currently | Fix |
|----|-------|-------------------|-----------|-----|
| M1 | **Sorting** | Default sort **highest POS**; options: case count, unpaid count, unpaid POS, paid count, bucket order, city name, executive name, lowest assigned count | v2 has no dashboard sort rules. Prototype sorts drill-down rows **alphabetically**. | Add a sort control with these options and default POS descending on every category table. |
| M2 | **Unclassified cases must be visible** | "Unclassified or exceptional cases must be explicitly shown rather than silently excluded" | Not shown in v2 dashboards or prototype | Add an explicit "Unclassified / Exceptions" row so Paid + Unpaid + Unclassified = total. |
| M3 | **Employee navigation** | Employee tabs: Home, My Cases, Transfers, **Collection, Profile**. Management main items: Dashboard, Cases, Allocation, Payments, Reports (others in a menu) | v2 employee phone tab bar is Home, My Cases, Transfers, **Releases, More** | Use the conversation's five tabs for the employee mobile web view; release requests start from My Cases. Management keeps the desktop sidebar with the five main items first and the rest grouped below. |
| M4 | **Schema gaps** | Lists `transfer_request_cases`, `release_request_cases`, `allocation_batch_items`, `allocation_templates`, `case_status_history`, `notifications` | v2 schema list has `allocation_strategies` and `payment_decisions`; a search found no `notifications` or `release_request_cases` table | Merge both lists into one canonical schema (v2 names win on overlap; add the missing tables). |
| M5 | **Unassigned flow ends in bulk assignment** | Unassigned → Bucket → City → individual cases → **bulk assignment** | Prototype opens the register but offers no assign action there | Add "Assign selected" from that register. |

### Minor / to verify

| ID | Item | Action |
|----|------|--------|
| N1 | Phase order: conversation has 12 milestones, v2 has 8 phases | Keep the v2 phases, each with its finished web UI screens. |
| N2 | Employee dashboard must show unpaid payment records separately, and bucket/city counts and POS for own cases | Verify v2 Section on employee dashboard covers these; add if missing. |
| N3 | Prototype covers 4 of 10 allocation methods and has no Excel or bulk-paste assignment | Fine for a prototype; must be built in real phases. |
| N4 | Prototype shows one payment per case, no multi-owner payments | Update the prototype data model after C3 is applied. |

---

## C. Corrective Action Prompt

Attach to AI Studio: the v2 spec, the conversation record, and the prototype HTML. Then send:

```text
CORRECTIVE INSTRUCTION – read before continuing

Attached are: (1) Mahavtaar_Intelligent_Case_Manager_Master_Prompt_v2.md, (2) Mahavtaar_Intelligent_Case_Manager_Complete_Conversation.md, (3) mahavtaar-case-manager-prototype.html.

PRECEDENCE: where the Conversation record and the v2 spec differ, the Conversation record (my business decisions) wins. Update your understanding and the spec accordingly. Do not rewrite parts that already agree.

PLATFORM DECISION: Web application, exactly as in v2: React + TypeScript + Vite + Tailwind frontend, PHP 8.2 + MySQL REST API on Hostinger shared hosting. Ignore every Android, Kotlin or Compose mention in the Conversation record. The Section 20 design system applies as written (management desktop UI, employee mobile-first web UI). In this environment use a mock API layer that implements the exact API contract (no database connection; DB_* values are dummies).

APPLY THESE CORRECTIONS:

C2. Payment files may contain a Paid/Unpaid decision column. If present, store the decision at upload (decision maker = uploader, decision timestamp = upload time). If blank, status = Pending Review for later decision. Keep amount, type, date and time, combined timestamp, source reference, and upload batch on every transaction.

C3. Define dashboard classification explicitly:
- Paid case = management confirmed full settlement (Already Paid).
- Unpaid case = not fully settled.
- Show a separate "has partial payment" indicator; never count partial payment as Paid.
- Transaction-level Paid/Unpaid stays independent and drives only collection totals.
- Employee total collection = SUM(Paid DAC transactions attributed to the employee). ECS and Special are excluded from it and shown separately.

M1. Every category table sorts by highest POS by default, with a sort control offering: case count, unpaid count, unpaid POS, paid count, bucket order, city name, executive name, lowest assigned count.

M2. Every Paid/Unpaid breakdown includes an explicit "Unclassified / Exceptions" row so Paid + Unpaid + Unclassified = total. Every count and POS must drill down to the exact Agreement IDs.

M3. Navigation. Management keeps the desktop sidebar with Dashboard, Cases, Allocation, Payments, Reports first, then Transfers, Release Requests, Ready to Assign, Rollback, Employees, Import History, Audit, Settings. Employee mobile web bottom tab bar: Home, My Cases, Transfers, Collection, Profile. Release requests start from My Cases.

M4. Produce one canonical database schema merging the v2 table list with these additions: transfer_request_cases, release_request_cases, allocation_batch_items, allocation_templates (use allocation_strategies if equivalent, no duplicates), case_status_history, notifications. Keep v2 names on overlap and list every table with its purpose.

M5. From Unassigned → Bucket → City → case list, provide a bulk "Assign selected" action that opens the allocation flow with the selection pre-loaded.

N1/N2. Every phase delivers backend, API and the finished web UI for its modules together. Verify the employee dashboard shows unpaid payment records separately, plus bucket-wise and city-wise counts and POS for the employee's own cases.

NEW PAYMENT CREDIT RULES (my latest decisions, they override anything in v2 that differs):

R1. A payment's credit goes to the executive whose ownership interval [assigned_at, released_at) contains the payment's actual date and time. An old payment stays locked to that executive forever, even if the case is reassigned later. A payment exactly at the release time belongs to the next owner.

R2. If a case was already paid at a time when no executive owned it, it is shown as "Already Paid" with no executive credit. It is recorded automatically (no management review needed) and listed in a separate management register "Already Paid - No Owner" so nothing is missed. [Assumed default, change only if I say so.]

R3. Rollback: the original payment stays with the original executive. A new payment that arrives during a rollback allocation goes to the rollback executive, using the same interval rule against the rollback allocation dates. Rollback assignment never changes earlier credit and is not a refund.

R4. Rollback payments are tagged "Rollback" and their Paid/Unpaid decision arrives through the same management payment upload (the Decision column), but they are shown separately in reports, with a "of which rollback" line.

R5. Payment type decides where it counts: a Paid DAC rollback payment counts in that executive's DAC collection; ECS and Special stay separate, exactly like all other payments. Only management-confirmed Paid transactions count.

OUTPUT NOW (do not start Phase 1 code yet):
1. A short list of everything in v2 you changed or will treat differently because of this message.
2. The updated Section 28 phase plan, each phase listing its API modules and UI screens.
3. The canonical schema table list (M4).
4. Any remaining conflict or ambiguity between the two documents, as questions (maximum 5, ranked by risk).

Then stop and wait for my "Approved, start Phase 1".
```

---

## D. After the corrective prompt

1. Check that the AI's output follows C1 to M5 before approving anything.
2. Ask me to **update the prototype** with C3, M1, M2, M5 and the employee mobile view.
3. Only then send "Approved, start Phase 1".

---

## E. Payment credit rules decided by voice (R1 to R5)

| Rule | Meaning |
|------|---------|
| R1 | Credit goes to the owner whose allocation-to-release interval contains the payment date and time. Old payments stay locked to that owner. Exact release time belongs to the next owner. |
| R2 | Paid at a time when nobody owned the case: Already Paid, no executive credit, recorded automatically and listed in a separate "Already Paid - No Owner" register. |
| R3 | Rollback: original payment stays with the original executive. New payments in the rollback period go to the rollback executive by the same interval rule. |
| R4 | Rollback payments are tagged and their Paid/Unpaid decision comes in the same management payment upload, shown separately in reports. |
| R5 | Payment type decides the bucket: Paid DAC counts in DAC collection, ECS and Special stay separate. |

Two points I assumed and you should confirm:
1. **R2:** no-owner payments become Already Paid automatically (v2 had them go to management review). Tell me if you want review first.
2. **R4:** "separately" means shown as its own line in reports ("of which rollback"), while a Paid DAC rollback payment still counts in the executive's DAC total.
