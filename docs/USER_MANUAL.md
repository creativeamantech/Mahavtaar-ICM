# Mahavtaar Intelligent Case Manager — Operations & UAT Manual

## 1. Two-Role Access Model

Mahavtaar Intelligent Case Manager enforces strictly **two roles**:

| Role | What they can access & do | What is blocked |
|---|---|---|
| **Management** | Full CRM: Overview, Main vs Team EMI Resolution & City-Priority DRR Matrix, Intelligence Feed, Case Register, Master Imports (`POS/BCC/Penal`), Smart Allocation Engine (all 12 methods + Bulk), Releases Queue & Ready-to-Assign Pool, Transfers & Direct Reassign, Payments Import / Decisions / Exceptions / Settlement, **Reassign Paid Cases** (plus explicit settled case reopening), All 28 Collection Reports, Clients (incl. Bucket Rules), Employees, Immutable Audit Log. | Cannot bypass approval checks where someone else's consent is required; cannot self-approve own release request. |
| **Employee** | Executive Home dashboard, **My Cases** mobile/desktop queue (own active & assigned Paid cases), **360° Case Drawer** (record customer feedback, notes, call/WhatsApp, request Release or Transfer), **My Releases**, **Transfers** (accept/reject incoming; track outgoing), and **My Collections** (read-only separated DAC / ECS / SPECIAL attribution). | Cannot initiate Paid case reassignment or settled case reopening (`403`); cannot view other employees' cases, Master Imports, Allocation Engine, Reversals, Settlement Confirmation, Reports Hub, Clients/Employees admin, or Audit Log. |

---

## 2. Management Daily Workflow (Simple English / Hinglish)

1. **Subah Login & Overview Check (`Management Overview`)**
   - Login karke **Management Overview** kholiye. Check total **Assigned POS**, **Unassigned Pool**, **Pending Releases**, **Pending Payment Decisions**, aur **Payment Exceptions**.
   - Click **Run Reconcile Check** anytime — system confirms unique Case POS matches the Case Register and DAC / ECS / SPECIAL totals remain strictly separated.
2. **Naya Master Allocation Sheet Upload (`Master Imports`)**
   - Select Client -> Upload bank/NBFC Excel/CSV -> Map columns -> Review new cases vs attribute updates (`BUCKET`, `POS`, `CITY`) -> Click **Commit Import**.
   - *Rule:* Existing active case ownership aur payment history kabhi overwrite nahi hoti.
3. **Cases Distribute Karna (`Smart Allocation` ya `Bulk Assign`)**
   - **Smart Allocation:** Select Unassigned / Ready-to-Assign pool cases -> Choose active authorized executives -> Pick distribution method (e.g., *POS Balanced*, *Bucket-Wise*, *City-Wise*, *ABC Ratio*, *Lower/Middle/Upper*, *Hybrid*) -> Inspect Preview totals & capacity bars -> Type `CONFIRM` to commit.
   - **Bulk Paste / Upload:** Paste `Agreement ID` list or upload CSV with `Employee Code`, inspect validation errors, exclude/fix bad rows, and commit.
4. **Releases & Transfers Manage Karna (`Releases`, `Ready Pool`, `Transfers`)**
   - Open **Releases** -> Review executive reason, remarks & last customer feedback -> **Approve** (moves case to Ready-to-Assign pool and closes executive ownership interval cleanly), **Clarify**, or **Reject**.
   - Use **Ready-to-Assign** queue aging filters to redistribute returned cases quickly.
5. **Payment Sheet Upload & Verify (`Payments`)**
   - Upload daily **DAC / ECS / SPECIAL** payment CSV with IST payment date & time -> System automatically attributes each payment to whoever owned the case at the exact payment timestamp (`[assigned_at, released_at)`).
   - Pending items appear in **Pending Decisions** -> Mark **PAID** or **UNPAID** (changing a decision later requires a mandatory reason).
   - Resolve any **Attribution Exceptions** (missing owner or missing timestamp) explicitly.
   - Partial payments stay `PARTIAL_PAID`; only when full settlement/foreclosure is verified, open **Settlement Candidates** and click **Confirm Settlement** (`ALREADY_PAID` + locked).
6. **Reassign Paid Cases (`Reassign Paid Cases`)**
   - When additional collection is needed on a previously Paid (`ALREADY_PAID` / `CONFIRMED_SETTLED`) case, Management selects 1+ eligible Paid cases, picks the target executive (same or another), enters a mandatory reason, inspects the reassignment preview, and commits.
   - *Guarantee:* Existing open ownership interval closes cleanly, a new `REASSIGN_PAID_CASE` interval opens, original payment transactions and historical DAC credit remain 100% unchanged, and `settlement_status` stays intact unless Management explicitly clicks **Reopen Settled Case** with a mandatory audit reason.

---

## 3. Employee Daily Workflow (Mobile & Desktop)

1. Open **Home** (`Executive Home`) to check today's **Active Cases & POS**, separated **DAC / ECS / SPECIAL** collections, **Zero-Feedback Cases**, and open release/transfer queues.
2. Open **My Cases** -> Filter by bucket or zero-feedback -> Tap **Call** or **WhatsApp** -> Log **Customer Feedback** immediately (disposition, contact status, PTP amount/date, remarks).
3. Need to return a case? Select case(s) -> Click **Request Release** -> Pick reason, add detailed remarks + last customer feedback -> Submit (`RELEASE_REQUESTED`).
4. Want to hand over to an eligible colleague? Select case(s) -> Click **Transfer** -> Pick active teammate -> Wait for colleague acceptance (and Management approval if client requires cross-check).

---

## 4. End-to-End UAT Acceptance Script (Section 36.6)

Run these 10 user checks against a fresh staging or Demo environment to sign off before go-live:

| Step | Action | Expected Verified Outcome |
|---|---|---|
| **UAT-01** | Open App -> Login as **Management** (`Enter Demo Workspace` or Prod Login) | Management sidebar loads (`Overview`, `Intelligence`, `Reports`, `Cases`, `Allocation`, `Imports`, `Releases`, `Transfers`, `Payments`, `Reassign Paid Cases`, `Clients`, `Employees`, `Audit Log`). |
| **UAT-02** | Open **Clients** & **Employees** | Create/edit works; deactivating an employee with active cases prompts Safe Deactivation handling instead of orphan cases. |
| **UAT-03** | Open **Master Imports** & upload a 5-row CSV | New agreements become `UNASSIGNED`; existing agreements log attribute history without breaking active ownership. |
| **UAT-04** | Open **Smart Allocation** -> pick `POS_BALANCED` -> **Generate Preview** | Preview shows per-exec count/POS bars, capacity check, and exact `batch_id`; committing updates every previewed case 1:1. |
| **UAT-05** | Switch to **Employee** -> open **My Cases** -> Add Feedback | Disposition saves to timeline and clears the case from Zero-Feedback filter. |
| **UAT-06** | As **Employee**, submit a **Release Request** | Case moves to `RELEASE_REQUESTED`; Employee cannot see an Approve button (API returns `403` if attempted). |
| **UAT-07** | As **Management**, approve the Release Request | Case moves to `READY_TO_ASSIGN`, `current_owner_id` becomes `null`, and previous ownership interval closes with `released_at`. |
| **UAT-08** | Open **Payments** -> Upload payment CSV with dual-owner timestamp | Payment attributes to the exact owner who held the case at `payment_ts`; DAC, ECS, and SPECIAL cards stay strictly separate. |
| **UAT-09** | Mark Pending Payment `PAID`, then attempt to change without reason | First decision succeeds (`200`); revision without reason is blocked (`422`); revision with reason succeeds and audits both states. |
| **UAT-10** | Open **Management Overview** -> click **Run Reconcile Check** -> open **Reports** -> Export CSV | Reconcile confirms `Reconciled: Verified`; all 28 reports load; CSV export separates DAC, ECS, and SPECIAL columns and logs `REPORT_EXPORTED`. |
