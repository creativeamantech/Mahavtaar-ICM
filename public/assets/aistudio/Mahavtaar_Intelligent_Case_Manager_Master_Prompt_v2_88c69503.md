# MAHAVTAAR INTELLIGENT CASE MANAGER

## Complete Production-Ready Web Application --- Master Development Prompt

Act as a senior software architect, PHP/MySQL engineer, financial
systems specialist, data analyst, principal product designer (enterprise
CRM UI/UX), frontend design-systems engineer, and QA engineer.

> **Version 2 enhancement directive.** This version adds an enterprise-CRM
> design system and screen specifications (Section 20), a "no dead UI"
> functional completeness contract (Section 31), explicit workflow state
> machines (Section 32), concrete algorithms and integrity mechanisms
> (Section 33), Hostinger implementation notes (Section 34), demo data
> (Section 35) and a UI/UX quality gate (Section 36). All original rules
> remain in force. **If visual polish ever conflicts with financial
> accuracy, ownership integrity or security, accuracy wins.**

Build a complete, production-ready, intelligent web-based Case
Management and Collection Allocation System for **Mahavtaar
Enterprises**.

This must be a functional business application connected to a real
database, not a static dashboard, visual prototype, or frontend-only
demonstration.

The application must prioritize:

-   Financial accuracy and data integrity.
-   Simple, clean and intuitive user experience.
-   Fast bulk operations.
-   Intelligent case allocation and distribution.
-   Immutable ownership and payment history.
-   Multi-client support.
-   Accurate real-time reporting.
-   Complete auditability.
-   Reliability under concurrent users.

Do not sacrifice accuracy for visual appearance or convenience.

------------------------------------------------------------------------

# 1. PRODUCT OBJECTIVE

Create a centralized platform to manage EMI collection cases, executive
allocation, case ownership, payment transactions, release requests,
shuffled allocations, rollback assignments, and management intelligence.

Management should be able to understand the complete business position
from one dashboard.

Employees should be able to manage their own assigned cases, request
case releases, request transfers, and view their individual collection
performance.

The platform should eliminate dependence on manually maintained Excel
allocation files while continuing to support Excel and Google Sheets as
import/export sources.

## Core modules

1.  Management Dashboard.
2.  Employee Dashboard.
3.  Multi-Client Management.
4.  Employee Management.
5.  Master Allocation Import.
6.  Case Management.
7.  Case Assignment.
8.  Smart Distribution Engine.
9.  Bulk Excel Assignment.
10. Bulk Paste Assignment.
11. Case Release Management.
12. Ready-to-Assign Pool.
13. Shuffle Allocation.
14. Transfer Requests.
15. Payment Upload and Reconciliation.
16. Payment Attribution.
17. Paid and Unpaid Management.
18. Rollback Management.
19. Collection Reports.
20. Case Intelligence and Analytics.
21. Excel/CSV Import and Export.
22. Audit History.
23. System Settings.

------------------------------------------------------------------------

# 2. TECHNOLOGY STACK

Build the application using the following stack.

## Backend

-   PHP 8.2 or later.
-   MySQL 8 / MariaDB compatible database.
-   PDO prepared statements.
-   REST API architecture.
-   Server-side business logic.
-   Database transactions.
-   Role-based access control.
-   Secure session management.
-   CSRF protection.
-   Input validation and output escaping.

## Frontend

Preferred: - React. - TypeScript. - Vite. - Tailwind CSS. - Reusable
component architecture. - TanStack Query or an equivalent server-state
library. - React Router. - Responsive charts and data tables.

If the hosting environment requires a simpler deployment, use a build
process that generates static frontend assets served by PHP.

Do not use a WebView-based mobile architecture. This is a browser-based
web application, designed to work on desktop, tablet and mobile
browsers.

## Database

-   MySQL/MariaDB is the primary system of record.
-   Monetary amounts must use DECIMAL, never floating-point types.
-   Store timestamps in UTC.
-   Display dates and times in Asia/Kolkata.
-   Use database indexes, foreign keys and unique constraints.
-   Use transactions for all critical allocation and financial
    operations.

## Hosting

Target Hostinger Business shared hosting.

The application must work without requiring Docker, a permanently
running Node.js process, Redis, or a dedicated server.

Use Node.js only during frontend development/build if required. Deploy
compiled frontend assets and PHP APIs to hosting.

Provide installation documentation, database migration scripts,
environment configuration, and deployment instructions.

------------------------------------------------------------------------

# 3. MULTI-CLIENT ARCHITECTURE

The application must support multiple organizations and financial
clients.

Each organization can manage multiple clients.

Examples of financial clients may include: - IDFC FIRST Bank. - Kotak
Mahindra Bank. - Bajaj Finance. - Axis Finance. - Other clients added by
management.

These are examples, not hardcoded client records.

All case, payment, allocation and reporting records must be associated
with the appropriate organization and client.

A user must never access another organization's data without explicit
authorization.

Agreement ID uniqueness:

`UNIQUE(organization_id, client_id, agreement_id)`

All database queries must apply the user's authorized organization and
client scope.

------------------------------------------------------------------------

# 4. USER ROLES AND PERMISSIONS

Implement exactly TWO application roles.

## Role 1: Management / Admin

Management can:

-   View all authorized client data.
-   Add and manage employees.
-   Upload master allocation files.
-   Upload payment files.
-   Import and export data.
-   Assign and reassign cases.
-   Use bulk assignment.
-   Use the Smart Distribution Engine.
-   Approve or reject release requests.
-   Manage Ready-to-Assign cases.
-   Shuffle cases.
-   Approve employee transfer requests.
-   Manage rollback cases.
-   Confirm case settlement.
-   Correct eligible data through controlled workflows.
-   View payment attribution.
-   View all dashboards and reports.
-   View audit logs.
-   Manage system settings.

## Role 2: Employee

Employees can:

-   View their own assigned active cases.
-   Search their own cases.
-   View customer and case details permitted by management.
-   Record permitted feedback and remarks.
-   Request case transfers.
-   Accept or reject incoming transfer requests.
-   Request release of their own cases.
-   View their release request status.
-   View their own payment attribution.
-   View DAC collection.
-   View ECS and Special separately.
-   View their own rollback assignments.
-   View their case ownership history.

Employees must not be able to:

-   Directly change ownership without authorization.
-   Approve their own release requests.
-   Change payment Paid/Unpaid decisions.
-   Change historical payment attribution.
-   Edit financial records.
-   Access other employees' private case records unless explicitly
    permitted by management.

Do not introduce a Team Leader role or hierarchy.

------------------------------------------------------------------------

# 5. DATABASE ARCHITECTURE

Design a normalized relational schema with appropriate indexes and
foreign keys.

At minimum, create the following logical tables.

## Identity and organization

-   organizations
-   clients
-   users
-   user_sessions
-   user_client_permissions
-   roles
-   permissions
-   audit_logs

## Case management

-   cases
-   case_attributes_history
-   case_feedback
-   case_status_history
-   case_documents
-   case_notes

## Ownership

-   case_ownership_history
-   case_transfer_requests
-   case_release_requests
-   case_release_history

## Allocation

-   allocation_batches
-   allocation_batch_items
-   allocation_strategies
-   allocation_strategy_rules
-   allocation_executives
-   allocation_preview_results
-   allocation_audit

## Payments

-   payment_upload_batches
-   payment_transactions
-   payment_attributions
-   payment_reversals
-   payment_decisions
-   payment_import_errors

## Settlement and rollback

-   case_settlements
-   rollback_cases
-   rollback_assignments
-   rollback_history

## Import/export

-   import_batches
-   import_rows
-   import_errors
-   export_logs

## Settings

-   system_settings
-   client_settings
-   executive_capacity_settings

Provide complete SQL migration scripts, seed scripts and an ER diagram.

Do not put everything into one oversized table.

Use organization_id and client_id wherever relevant.

------------------------------------------------------------------------

# 6. MASTER CASE RECORD

Every Agreement ID must have one canonical case record.

Required fields:

-   id
-   organization_id
-   client_id
-   agreement_id
-   customer_name
-   mobile_number
-   city
-   bucket
-   emi_amount
-   principal_outstanding
-   approximate_foreclosure_amount
-   current_owner_id
-   case_status
-   settlement_status
-   is_locked
-   created_at
-   updated_at

Additional fields can be added when justified.

The Agreement ID must be the primary business identifier.

Do not create duplicate case records when the same Agreement ID appears
in multiple imports.

Master Allocation imports should update the canonical case record
according to defined field-level update rules.

Changes to city, bucket, POS or other reporting attributes must be
historically traceable.

If historical city-wise or bucket-wise reporting is required, use
effective-dated attribute history or reporting snapshots. Do not
silently rewrite historical reporting classifications.

POS must be calculated from unique case records, not payment
transactions.

Never sum the POS repeatedly because a case has multiple payment
records.

------------------------------------------------------------------------

# 7. CASE OWNERSHIP ENGINE

Ownership must be historically accurate.

Create an immutable ownership history.

Each ownership record must include:

-   case_id
-   owner_id
-   assigned_at
-   released_at
-   assignment_type
-   assigned_by
-   assignment_batch_id
-   transfer_reference
-   release_reference

Ownership periods use half-open intervals:

`[assigned_at, released_at)`

At the exact transfer timestamp, the new executive becomes the owner.

Rules:

1.  A case may have only one active owner.
2.  Historical ownership periods must never be deleted.
3.  Reassignment must close the old ownership period and create a new
    one.
4.  All ownership changes must occur in a database transaction.
5.  Use row locking with `SELECT ... FOR UPDATE` where appropriate.
6.  Prevent overlapping ownership intervals.
7.  Handle concurrent assignment attempts safely.
8.  Record the exact ownership timestamp.
9.  Do not guess ownership if a payment timestamp does not match an
    ownership period.
10. Flag missing or ambiguous attribution for management review.

Keep ownership and payment attribution as separate concepts.

------------------------------------------------------------------------

# 8. CASE STATUS AND SETTLEMENT

Implement separate case-level settlement status and payment transaction
decisions.

Suggested case states:

-   Unassigned.
-   Active.
-   Release Requested.
-   Ready to Assign.
-   Already Paid.
-   Rollback Assigned.
-   Rollback Closed.
-   Restricted / Under Review.

Payment transaction states:

-   Pending Review.
-   Paid.
-   Unpaid.
-   Reversed, where supported by a separate reversal event.

A partial payment must not automatically make a case Already Paid.

Only management can confirm that the case is fully settled.

When management confirms full settlement:

-   Mark case as Already Paid.
-   Store settlement confirmation timestamp and user.
-   Remove it from normal employee active workload.
-   Lock ordinary assignment.
-   Preserve all ownership and payment history.
-   Allow a separate management-only rollback workflow when required.

------------------------------------------------------------------------

# 9. PAYMENT MANAGEMENT AND ATTRIBUTION

This module is financially critical.

One Agreement ID may have multiple payment transactions.

Each transaction must have its own:

-   Transaction ID.
-   Agreement ID.
-   Amount.
-   Payment type.
-   Actual payment date.
-   Actual payment time.
-   Payment timestamp.
-   Management Paid/Unpaid decision.
-   Upload batch.
-   Source reference.
-   Decision maker.
-   Decision timestamp.
-   Owner at payment timestamp.
-   Ownership history reference.
-   Attribution status.

Payment types:

1.  DAC.
2.  ECS.
3.  SPECIAL.

## Collection calculation

Employee total collection must equal:

`SUM(amount WHERE decision = 'PAID' AND payment_type = 'DAC' AND attributed_owner_id = employee_id)`

ECS and SPECIAL must never be included in DAC collection totals.

They must remain separately visible in reports.

Unpaid transactions do not count as realized collection.

Do not combine DAC, ECS and SPECIAL into one employee collection figure.

## Payment attribution

For every transaction:

1.  Read the actual payment timestamp.
2.  Identify the ownership period containing that timestamp.
3.  Attribute the transaction to that historical owner.
4.  Preserve the original attribution.
5.  Flag cases where ownership cannot be determined.

The upload timestamp must never replace the actual payment timestamp.

Paid payment attribution must not change when a case is reassigned
later.

## Financial integrity

-   Use DECIMAL for money.
-   Store original payment transactions permanently.
-   Do not delete financial history.
-   Reversals must be separate financial events.
-   Prevent duplicate imports using reliable source references and
    idempotency rules.
-   Do not treat rollback reassignment as a financial reversal.
-   Do not infer Paid from amount or cumulative totals.

Management explicitly decides Paid or Unpaid for each transaction.

------------------------------------------------------------------------

# 10. CASE RELEASE MANAGEMENT

Create a dedicated Case Release workflow.

## Employee release request

Employees can select one or more cases from My Cases.

Mandatory information:

-   Release reason.
-   Remarks.
-   Last action or feedback.
-   Submission timestamp.

Suggested release reasons:

-   Customer not contactable.
-   Wrong contact details.
-   Customer shifted.
-   Customer dispute.
-   Dealer issue.
-   Fraud concern.
-   Customer unavailable.
-   Repeated unsuccessful attempts.
-   Other.

Allow management to configure additional reasons.

## Release approval

Management can:

-   Approve.
-   Reject.
-   Return for clarification.

Management must see:

-   Agreement ID.
-   Current executive.
-   Ownership duration.
-   Customer details.
-   Previous feedback.
-   Payment history.
-   Last contact date.
-   Release reason.
-   Remarks.

A release request does not change ownership until approved.

On approval:

-   Close the existing ownership period.
-   Record the release timestamp.
-   Remove the case from the executive's active workload.
-   Move eligible cases into Ready to Assign.
-   Preserve all historical records.

On rejection, the case remains with the original owner.

------------------------------------------------------------------------

# 11. READY-TO-ASSIGN POOL

Create a separate Ready to Assign module.

Display:

-   Agreement ID.
-   Client.
-   City.
-   Bucket.
-   POS.
-   EMI.
-   Previous executive.
-   Previous assignment date.
-   Release reason.
-   Release approval date.
-   Days in Ready to Assign.

Filters:

-   Client.
-   City.
-   Bucket.
-   POS range.
-   Release reason.
-   Previous executive.
-   Date range.

Management can select multiple eligible cases and distribute them using
the Smart Distribution Engine.

Only eligible cases can enter this pool.

Exclude:

-   Fully settled cases.
-   Rollback-locked cases.
-   Cases under restricted review.
-   Cases with unresolved ownership conflicts.
-   Cases with pending release approval.

------------------------------------------------------------------------

# 12. SMART DISTRIBUTION ENGINE

This is one of the most important features.

Management must be able to select cases and distribute them among
executives using multiple algorithms.

Do not implement allocation as a simple dropdown with fake results.

Create a real allocation engine with configurable rules, preview
calculations and transactional execution.

## A. Case selection methods

Management can select cases using:

1.  Individual Agreement ID selection.
2.  Select all filtered cases.
3.  Select by client.
4.  Select by city.
5.  Select by bucket.
6.  Select Assigned cases.
7.  Select Unassigned cases.
8.  Select Ready to Assign cases.
9.  Select by POS range.
10. Select by EMI range.
11. Select by foreclosure amount.
12. Select by case age.
13. Select by previous executive.
14. Select by release date.
15. Select by release reason.
16. Upload Excel/CSV.
17. Bulk paste Agreement IDs.
18. Combine multiple filters.
19. Exclude selected cases manually.

Show the total number of selected unique Agreement IDs and total POS
before proceeding.

## B. Executive selection

Management can select:

-   One executive.
-   Multiple executives.
-   All active eligible executives.
-   Executives filtered by client.
-   Executives filtered by city or eligibility.
-   Executives with available capacity.

Allow manual inclusion and exclusion of executives.

## C. Allocation methods

Implement all of the following.

### 1. Equal Distribution

Distribute the selected cases equally among selected executives.

Example:

100 cases across 5 executives = 20 cases each.

When the total is not divisible, distribute the remainder using a
defined deterministic ordering or rotation rule.

### 2. Round Robin

Distribute one case at a time in rotation.

Example:

A → B → C → D → A → B.

Allow a configurable starting executive.

### 3. ABC Ratio Distribution

Allow management to define a ratio or percentage per executive.

Example:

-   Executive A: 50%.
-   Executive B: 30%.
-   Executive C: 20%.

Validate that the total ratio equals 100%.

Provide clear rounding and remainder allocation rules.

### 4. Lower / Middle / Upper Distribution

Allow cases to be divided into three groups based on a selected metric:

-   POS.
-   EMI amount.
-   Foreclosure amount.
-   Case age.
-   Another supported numeric metric.

Provide two options:

-   Quantile-based split: approximately equal numbers of cases in each
    group.
-   Value-range split: management defines thresholds.

Allow management to assign different groups to different executives or
distribute each group independently.

Make it clear that Lower, Middle and Upper describe the selected metric,
not case quality.

### 5. POS-Balanced Distribution

Balance total principal outstanding across executives.

The objective is to reduce the difference between each executive's
assigned POS while respecting eligibility constraints.

Do not optimize only for case count.

### 6. Weighted Distribution

Allow each executive to have a configurable weight or capacity.

Example:

Executive A weight 1.0, B weight 1.5, C weight 0.5.

Use weights to determine allocation shares.

### 7. Random Shuffle

Randomly distribute cases among selected executives.

Requirements:

-   Use a secure random generator.
-   Save the random seed or equivalent reproducibility information.
-   Record the algorithm and settings.
-   Allow reproducible previews.
-   Support optional balancing constraints.

### 8. Bucket-Wise Distribution

Divide cases by bucket first.

Then distribute each bucket among eligible executives.

Example:

-   B1 cases distributed equally.
-   B3 cases distributed equally.
-   B5 cases distributed equally.

Buckets must be loaded dynamically from actual data.

### 9. City-Wise Distribution

Distribute cases according to city eligibility and selected executive
preferences.

Allow management to define:

-   Executives eligible for each city.
-   City-specific allocation rules.
-   Equal or weighted allocation within each city.

### 10. Executive Capacity-Based Distribution

Allow each executive to have a maximum active case count or POS
capacity.

Never allocate beyond configured capacity unless management explicitly
overrides it.

### 11. Custom Distribution

Management can enter an exact case count or percentage for each
executive.

The system must validate that the requested distribution matches the
selected case count.

### 12. Hybrid Distribution

Allow combining methods.

Example:

1.  Divide cases by bucket.
2.  Balance POS within each bucket.
3.  Respect executive city eligibility.
4.  Allocate according to executive capacity.
5.  Use Round Robin for remaining cases.

Allow management to save this combination as a reusable strategy.

## D. Allocation configuration

Provide dynamic controls based on the selected method.

Examples:

-   Starting executive for Round Robin.
-   Percentage per executive for ABC.
-   Thresholds for Lower/Middle/Upper.
-   POS balancing target.
-   Executive weight.
-   Executive maximum case count.
-   City eligibility.
-   Bucket eligibility.
-   Random shuffle settings.
-   Remainder distribution rule.

Do not show irrelevant settings for methods that do not use them.

## E. Allocation preview

Before committing, show:

-   Total selected cases.
-   Total selected POS.
-   Number of selected executives.
-   Cases per executive.
-   POS per executive.
-   Bucket-wise distribution.
-   City-wise distribution.
-   Lower/Middle/Upper distribution.
-   Current active workload.
-   Projected active workload.
-   Capacity violations.
-   Distribution imbalance.
-   Invalid or excluded cases.

Provide comparison between:

-   Current workload.
-   Proposed workload.
-   Workload difference.
-   Current POS.
-   Proposed POS.

Highlight any imbalance or constraint violation.

Allow management to change the configuration and regenerate the preview.

## F. Execution

Only management can confirm assignment.

The complete assignment batch must be atomic:

-   Either every validated assignment succeeds.
-   Or the entire batch fails without partial assignment.

Use database transactions and row-level locking.

Revalidate ownership and eligibility immediately before commit.

If any selected case has changed since preview, invalidate the preview
and require recalculation.

Preserve all previous ownership history.

## G. Saved allocation strategies

Allow management to save reusable templates, such as:

-   Equal Distribution.
-   POS Balanced.
-   Bucket Wise.
-   City Wise.
-   Monthly Shuffle.
-   High POS Balanced.
-   Custom Indore Allocation.

Save:

-   Method.
-   Rules.
-   Filters.
-   Executive weights.
-   Capacity constraints.
-   Configuration.
-   Creator.
-   Creation timestamp.

Templates must not retain stale case selections or silently allocate
cases when reopened.

------------------------------------------------------------------------

# 13. BULK ASSIGNMENT

Provide three assignment methods.

## Method 1: Excel / CSV Upload

Accept:

-   XLSX.
-   XLS.
-   CSV.

Example:

  Agreement ID   Executive Name
  -------------- ----------------
  187329802      Rahul
  178868190      Amit
  184963696      Priya

Support downloadable templates.

Validate all rows before assignment.

## Method 2: Bulk Paste

Provide a large paste area.

Support:

-   Tab-separated data.
-   Comma-separated data.
-   Newline-separated data.
-   Agreement ID + Executive Name.
-   Agreement ID only, with one selected executive.

Example:

``` text
187329802    Rahul
178868190    Amit
184963696    Priya
```

Detect column order where safely possible, but ask for mapping when
ambiguous.

## Method 3: Manual Bulk Assignment

Management can:

-   Filter cases.
-   Select multiple rows.
-   Select one or more executives.
-   Choose an allocation method.
-   Preview the distribution.
-   Confirm assignment.

## Validation rules

Flag:

-   Agreement ID not found.
-   Duplicate Agreement ID.
-   Executive not found.
-   Inactive executive.
-   Executive not authorized for the client.
-   Case already assigned.
-   Case already settled.
-   Rollback-locked case.
-   Pending release request.
-   Ownership conflict.
-   Invalid data.

Do not silently ignore errors.

Allow management to download the error report.

For strict batch operations, do not partially commit.

Provide an explicit option to remove invalid rows, generate a new
preview and submit the remaining valid batch.

## Bulk assignment audit

Record:

-   Batch ID.
-   Original file name.
-   Import method.
-   Operator.
-   Timestamp.
-   Selected cases.
-   Previous owners.
-   New owners.
-   Allocation method.
-   Allocation configuration.
-   Success/failure.
-   Error details.

------------------------------------------------------------------------

# 14. TRANSFER REQUESTS

Employees can request transfer of one or multiple cases to another
employee.

Recipient acceptance is required.

Management can directly reassign without recipient acceptance.

Batch transfer requests must be atomic.

A transfer request must not alter ownership until approved and accepted
according to the workflow.

Record:

-   Requesting employee.
-   Receiving employee.
-   Cases.
-   Reason.
-   Request timestamp.
-   Decision.
-   Acceptance timestamp.
-   Final ownership timestamp.

------------------------------------------------------------------------

# 15. ROLLBACK MANAGEMENT

Create a separate rollback workflow.

Fully settled cases may be assigned for rollback by management through a
dedicated exception.

Track separately:

-   Original executive.
-   Original ownership history.
-   Original payment attribution.
-   Original payment amount.
-   Original payment type.
-   Rollback executive.
-   Rollback assignment date.
-   Rollback status.
-   Rollback remarks.
-   Rollback closure date.

Rollback assignment must not change original DAC collection credit.

Rollback cases must not appear in ordinary active workload.

Financial reversal, where necessary, must be recorded as a separate
transaction.

------------------------------------------------------------------------

# 16. MANAGEMENT DASHBOARD

Create an intelligent dashboard powered entirely by real database data.

Do not hardcode example figures in production.

If no real data is connected, clearly label the environment as Demo.

## Dashboard KPI cards

-   Total Cases.
-   Total POS.
-   Assigned Cases.
-   Assigned POS.
-   Unassigned Cases.
-   Unassigned POS.
-   Paid Cases.
-   Paid POS.
-   Unpaid Cases.
-   Unpaid POS.
-   Pending Settlement Review.
-   Ready to Assign.
-   Release Requests.
-   Rollback Cases.
-   Total DAC Collection.
-   Total ECS.
-   Total Special.

Each card must be clickable.

Clicking a card opens the exact underlying case or transaction register.

## Filter hierarchy

The order must be exactly:

1.  Assigned / Unassigned.
2.  Bucket.
3.  City.
4.  Executive.

Executive selection is available only when Assigned is selected.

For Unassigned, do not show an executive selector.

Filters must cascade dynamically from database records.

Do not hardcode bucket names, city names or employee names.

Paid/Unpaid filters must be available at appropriate levels.

Preserve filters while navigating into details and returning to
summaries.

## Dashboard hierarchy

Portfolio Overview\
→ Assigned / Unassigned\
→ Bucket\
→ City\
→ Executive\
→ Paid / Unpaid\
→ Agreement ID Register

Every level must show:

-   Case count.
-   Total POS.
-   Paid case count.
-   Paid POS.
-   Unpaid case count.
-   Unpaid POS.
-   Pending/unknown categories where relevant.

Use unique case records for POS aggregation.

------------------------------------------------------------------------

# 17. INTELLIGENCE AND ANALYTICS

Build an intelligence layer that analyzes actual uploaded records.

Examples:

-   Which city has the highest unpaid POS?
-   Which bucket has the largest case concentration?
-   Which executives have the highest active POS?
-   Which executives have unusually low allocation?
-   Which cases have remained unassigned longest?
-   Which released cases are waiting too long?
-   Which buckets have the largest allocation gaps?
-   Which executives have the highest DAC collection?
-   Which city has the highest DAC collection?
-   Which executives have a high number of low-contact cases?
-   Which cases have repeated release requests?
-   Where is workload imbalance occurring?

All insights must be derived from actual database data.

Show the supporting Agreement IDs when an insight is opened.

Do not invent conclusions when data is insufficient.

Clearly distinguish:

-   Verified facts.
-   Calculated indicators.
-   Suggested actions.
-   Incomplete data.

Do not automatically change assignments based on AI suggestions.

AI may recommend a strategy, but management must approve execution.

------------------------------------------------------------------------

# 18. COLLECTION REPORTS

Create the following reports:

1.  City-wise case allocation.
2.  Bucket-wise case allocation.
3.  Executive-wise case allocation.
4.  City-wise DAC collection.
5.  Bucket-wise DAC collection.
6.  Executive-wise DAC collection.
7.  Employee-wise city collection.
8.  Employee-wise bucket collection.
9.  City + bucket collection.
10. ECS by city and bucket.
11. Special by city and bucket.
12. Unpaid cases by city and bucket.
13. Paid cases by city and bucket.
14. Rollback by city and bucket.
15. Released cases by executive.
16. Ready-to-Assign ageing.
17. Ownership duration.
18. Transfer history.
19. Payment attribution history.
20. Allocation performance.
21. Executive workload comparison.
22. Allocation gap analysis.

All case reports must include count and POS.

Payment reports must separately display DAC, ECS and SPECIAL.

Provide date filters, client filters, export and drill-down.

------------------------------------------------------------------------

# 19. EMPLOYEE DASHBOARD

Keep the employee experience simple.

Show:

-   My Active Cases.
-   My Active POS.
-   My DAC Collection.
-   My ECS.
-   My Special.
-   My Pending Release Requests.
-   My Incoming Transfer Requests.
-   My Rollback Cases.

My Cases page:

-   Agreement ID.
-   Customer name.
-   Mobile number.
-   City.
-   Bucket.
-   EMI.
-   POS.
-   Foreclosure amount.
-   Latest feedback.
-   Assignment date.
-   Case status.

Allow employees to search and filter their own cases.

Every record must open a detailed case view with authorized history and
actions.

------------------------------------------------------------------------

# 20. USER INTERFACE AND DESIGN SYSTEM (ENTERPRISE CRM STANDARD)

The interface must look and behave like a premium, enterprise-grade CRM
built by a world-class product company. The reference quality bar is the
polish and clarity of Salesforce Lightning, HubSpot, Stripe Dashboard,
Linear and Attio: calm, data-dense but legible, fast, and trustworthy
with money.

This is a financial operations tool used all day by collection managers.
Optimize for speed, scanning, accuracy and low eye fatigue, not decoration.

## 20.1 Design principles

1.  **Data first.** Numbers, tables and status are the hero. Chrome is quiet.
2.  **One primary action per view.** Exactly one filled primary button per
    screen region; everything else secondary, ghost or in a menu.
3.  **Progressive disclosure.** Show the summary first, details on demand
    (drawer, expand row, drill-down). Never dump 40 columns by default.
4.  **Trust through clarity.** Every money figure shows currency, unit and
    its exact source on hover or drill-down. Every status has a plain-language
    tooltip.
5.  **Safe by design.** Destructive and financial actions are visually
    distinct, require confirmation, and always show the exact impact
    ("Assign 1,240 cases (POS ₹4.82 Cr) to 6 executives").
6.  **Consistency over novelty.** The same pattern for the same job on every
    screen (filters, bulk actions, drawers, wizards, empty states).
7.  **No decorative motion.** Motion only to explain state change (150-200 ms
    ease-out). Respect `prefers-reduced-motion`.
8.  **No fake polish.** No placeholder charts, lorem ipsum, dead buttons,
    hardcoded executive names or invented statistics.

## 20.2 Design tokens (implement as CSS variables + Tailwind theme)

All visual values come from tokens. No hardcoded hex values in components.

### Color

-   **Neutral scale (slate):** 50 `#F8FAFC`, 100 `#F1F5F9`, 200 `#E2E8F0`,
    300 `#CBD5E1`, 400 `#94A3B8`, 500 `#64748B`, 600 `#475569`,
    700 `#334155`, 800 `#1E293B`, 900 `#0F172A`.
-   **Brand (configurable per organization in Settings):** default deep
    indigo `#3730A3` (primary), hover `#312E81`, subtle tint `#EEF2FF`.
    Optional saffron accent `#F59E0B` used sparingly (logo accent, highlights),
    never for status.
-   **Semantic status colors (always paired with an icon and text, never
    color alone):**
    -   Success / Paid: green `#15803D` on `#DCFCE7`.
    -   Warning / Pending / Release Requested: amber `#B45309` on `#FEF3C7`.
    -   Danger / Unpaid / Error / Restricted: red `#B91C1C` on `#FEE2E2`.
    -   Info / Active / Assigned: blue `#1D4ED8` on `#DBEAFE`.
    -   Neutral / Unassigned: slate `#475569` on `#F1F5F9`.
    -   Special states: Ready to Assign violet `#6D28D9` on `#EDE9FE`;
        Rollback orange `#C2410C` on `#FFEDD5`; Already Paid / Settled teal
        `#0F766E` on `#CCFBF1`.
-   **Payment type colors (consistent everywhere, including charts):**
    DAC indigo, ECS teal, SPECIAL amber. They are never merged in any chart,
    legend or total.
-   **Dark mode:** full token set for dark theme, user-selectable plus
    "system". Contrast must remain WCAG AA in both themes.

### Typography

-   Font: **Inter** (variable) with system fallback stack; Noto Sans Devanagari
    fallback for Hindi text. Self-host fonts (no external requests).
-   Scale: 12 / 13 / 14 (base) / 16 / 20 / 24 / 30 px. Table body 13 px.
-   Weights: 400, 500, 600 only.
-   **All numbers use tabular figures** (`font-variant-numeric: tabular-nums`)
    and are right-aligned in tables.

### Spacing, radius, elevation

-   4 px base grid; spacing steps 4, 8, 12, 16, 20, 24, 32, 48.
-   Radius: 6 px controls, 8 px cards, 12 px modals and drawers.
-   Elevation: 1 px border by default; soft shadow only for popovers, drawers
    and modals. No heavy shadows or gradients on data surfaces.

### Money and number formatting (mandatory, centralized helper)

-   Indian grouping via `Intl.NumberFormat('en-IN')`: `₹12,34,567.00`.
-   Compact form on KPI cards: `₹4.82 Cr`, `₹37.5 L`, with the full exact value
    in a tooltip and in exports.
-   Never round money in tables; always show two decimals.
-   Negative amounts use a minus sign and danger color, never parentheses.
-   Counts use Indian grouping too (`1,24,000`).
-   Dates display as `21 Dec 2026, 03:45 PM IST`; relative time ("3 h ago") with
    the absolute time in a tooltip.

## 20.3 Application shell (desktop)

-   **Left sidebar** (256 px expanded, 72 px collapsed, state remembered):
    organization logo and name, grouped navigation with icons (Lucide), active
    item highlight with a brand-tinted background and left accent bar,
    count badges for actionable queues (Release Requests, Pending Payment
    Decisions, Transfers, Ready to Assign), user card at the bottom.
-   **Top bar** (56 px, sticky): breadcrumb trail, **global search** (opens the
    command palette), client switcher (with "All authorized clients"),
    notifications bell with unread count, help menu, environment badge
    (`DEMO` / `UAT` / hidden in production), user menu (profile, theme,
    sign out).
-   **Command palette** (`Ctrl/Cmd + K`): search cases by Agreement ID,
    customer name, mobile number, executive; jump to any page; run quick
    actions ("New allocation", "Upload payments"). Results grouped, keyboard
    navigable, permission-scoped, and server-backed.
-   **Page header pattern** on every page: title, one-line description, primary
    action on the right, secondary actions in an overflow menu, last-refreshed
    time and a manual refresh control for data pages.
-   **Sticky filter bar** under the page header with removable filter chips,
    "Saved views" dropdown, and "Reset filters".
-   Content max-width fluid for tables; centered 1200 px max for forms and
    settings pages.

## 20.4 Core reusable components (build once, reuse everywhere)

Create a documented component library in `/frontend/src/components/ui` and a
hidden `/design-system` route (management only, disabled in production) that
renders every component in every state.

1.  **Button** variants: primary, secondary, ghost, danger, link; sizes sm/md;
    loading state with spinner and disabled while pending (prevents double
    submit).
2.  **KPI Card**: label, primary value, secondary value (POS or count), trend
    delta vs previous period (only when real comparison data exists),
    sparkline (optional), click target that navigates to the exact filtered
    register. Skeleton and error states.
3.  **DataTable (enterprise grid)**, the most important component:
    -   Server-side pagination, sorting and filtering. Page sizes 25/50/100/200.
    -   Sticky header, sticky first column(s), horizontal scroll only inside
        the table container.
    -   Column chooser, column reorder, column resize, pin left/right.
    -   Density toggle (compact 32 px / comfortable 44 px rows).
    -   Row selection with checkbox, shift-click range selection, "select all
        on this page" vs "select all N matching filters" (explicit, with count
        and POS shown).
    -   **Floating bulk-action bar** appears on selection: count, total POS,
        actions (Assign, Release, Export, etc.), Clear.
    -   Per-column header filters (text, multi-select, numeric range, date
        range).
    -   Saved views (columns, sort, filters) per user, shareable by management.
    -   Totals row (server-computed over the filtered set, not the current
        page).
    -   Row click opens the **Case Drawer**; keyboard: arrow keys move, Enter
        opens, Space selects, Esc closes.
    -   Virtualized rendering for large pages, with accessible roles.
    -   Empty, loading (skeleton rows), error (retry) and "no results for
        these filters" states.
    -   Export of the exact filtered set (CSV/XLSX), generated server-side.
4.  **Case Drawer (360° record view)**, right-side, 640 px, resizable, opens
    over the list without losing table state, deep-linkable by URL:
    -   Header: Agreement ID (copy button), customer name, client, status
        badges, owner avatar, quick actions (permission-aware).
    -   Tabs: **Overview** (identity, contact with click-to-call and WhatsApp
        links, loan values: EMI, POS, foreclosure, bucket, city), **Ownership
        timeline**, **Payments** (each transaction with type, amount,
        decision, attributed owner), **Feedback & Notes**, **Releases &
        Transfers**, **Documents**, **Audit**.
    -   Ownership timeline: vertical timeline of intervals
        `[assigned_at, released_at)`, owner, assignment type, who assigned,
        batch reference, duration.
    -   Employees see only the tabs and fields management permits.
5.  **Filter system**: filter chips with operator (is / is any of / between /
    contains), AND logic, filter state serialized into the URL so views are
    shareable and survive refresh and back-navigation.
6.  **Status Badge**: one component mapping every domain status to color,
    icon, label and tooltip from a single registry.
7.  **Stat Breakdown Table** (dashboard hierarchy rows): count, POS, Paid
    count/POS, Unpaid count/POS, Pending/Unknown, with proportional inline
    bars and a clickable drill-down.
8.  **Wizard / Stepper** for multi-step workflows (Allocation, Imports,
    Payment reconciliation, Rollback assignment): numbered steps, per-step
    validation, Back/Next, progress preserved on refresh (server-side draft).
9.  **Confirm Dialog** with impact summary. For financial and bulk-ownership
    actions, show a summary table and require typing a short confirmation
    word (for example `ASSIGN`) when more than a configurable number of cases
    (default 100) or any monetary decision is involved.
10. **Toast and inline alerts**: success auto-dismisses; errors persist until
    dismissed and include a request reference for support.
11. **Forms**: labels above inputs, inline validation on blur and on submit,
    error text under the field, required markers, input masks for mobile and
    amount, unsaved-changes guard.
12. **Charts** (responsive, accessible, colorblind-safe, with table
    alternative): bar, stacked bar, line, donut (max 6 slices), heatmap
    (city x bucket). Every chart element is clickable and drills down.
    Axis labels use Indian compact formatting.
13. **Avatar and executive chip**: initials avatar, name, city; offline or
    inactive indicator.
14. **Empty states**: friendly icon, one-line explanation, one clear next
    action ("Upload master allocation").
15. **Skeleton loaders** everywhere data loads; no layout shift; no spinners
    over blank pages.
16. **Side-by-side diff view** for attribute changes (before/after) used in
    audit and master-import update previews.
17. **File dropzone** with type/size validation, progress bar and cancel.
18. **Notification center**: release requests, transfer requests, import
    completed, payment exceptions, preview invalidated.

## 20.5 Screen specifications

Each screen below must ship fully wired to the real API. "Wired" means the
data, filters, actions and permissions are real (see Section 31).

### Management Dashboard

-   Top row: compact KPI cards (all KPIs from Section 16), grouped into
    **Portfolio**, **Workflow Queues**, and **Collections (DAC / ECS /
    Special shown as three separate cards, never summed)**.
-   Global filter strip in the exact hierarchy required by Section 16:
    Assigned/Unassigned, Bucket, City, Executive (executive control hidden
    unless Assigned is selected), plus client and date range.
-   Main area: **drill-down hierarchy panel** (Portfolio, Assigned/Unassigned,
    Bucket, City, Executive, Paid/Unpaid, Agreement register) as an
    expandable tree-table with breadcrumbs; each row uses the Stat Breakdown
    pattern.
-   Right column: **Intelligence feed** (Section 17) with insight cards
    labeled *Verified fact*, *Calculated indicator*, *Suggested action* or
    *Incomplete data*; "View supporting cases" opens the exact register.
-   Charts: workload by executive (cases and POS), unpaid POS by city,
    allocation gap by bucket, Ready-to-Assign ageing.
-   Data freshness label ("Updated 12 s ago") and manual refresh.

### Cases (register)

-   Full DataTable with all required fields, saved views ("My unassigned",
    "High POS unpaid", "Release requested").
-   Advanced filter panel (all selection methods listed in Section 12-A).
-   Bulk actions bar: Assign, Distribute (opens Allocation wizard with the
    selection pre-loaded), Release to pool (management), Export, Lock/Unlock
    (management).
-   Case Drawer on row click.

### Allocation (Smart Distribution Engine) — 5-step wizard

1.  **Select cases**: tabs for Filters, Paste IDs, Upload file, Ready-to-Assign
    pool. Live counter: *N unique Agreement IDs · POS ₹X*. Manual exclusions.
    Invalid or ineligible cases listed with reasons.
2.  **Select executives**: searchable multi-select table with city,
    current active cases, current active POS, capacity remaining, weight,
    eligibility flags; include/exclude toggles; filter by client, city,
    available capacity.
3.  **Choose method and configure**: method cards (Equal, Round Robin, ABC
    ratio, Lower/Middle/Upper, POS-balanced, Weighted, Random shuffle,
    Bucket-wise, City-wise, Capacity-based, Custom, Hybrid). Only the controls
    relevant to the chosen method render. Hybrid uses a drag-orderable rule
    stack. "Load saved strategy" and "Save as strategy".
4.  **Preview**: side-by-side **Current vs Proposed** table per executive
    (cases, POS, delta), bucket and city matrices, L/M/U split, imbalance
    meter (max-min spread, coefficient of variation), capacity violation
    banners, excluded-case list. A **Regenerate** control changes config
    without losing context. Random shuffle shows the saved seed and a
    "reproduce this exact preview" option. Preview is stamped with a
    `preview_token` (see Section 33).
5.  **Confirm and execute**: impact summary, typed confirmation when over
    threshold, atomic commit, then a result page with batch ID, counts,
    downloadable assignment sheet and a link to the audit record. If the
    preview became stale, show exactly which cases changed and force
    regeneration.

### Release & Shuffle

-   Tabs: **Requests** (queue), **Ready to Assign**, **Shuffle History**.
-   Requests: master-detail layout. List on the left (filter by client,
    executive, reason, age); detail on the right showing every item required in
    Section 10 (ownership duration, last contact, payment history, feedback,
    remarks). Actions: Approve, Reject (reason required), Return for
    clarification (message required), with bulk approve for selected requests.
    Keyboard shortcuts `A`, `R`, `C`, `J/K` to move.
-   Ready to Assign: DataTable with the required filters and "Days in pool"
    ageing colour scale; "Distribute selected" opens the Allocation wizard at
    step 2.

### Payments — reconciliation workbench

-   Upload wizard: file, column mapping, preview, duplicate detection,
    validation errors, confirmation.
-   **Decision workbench**: tabbed queues (Pending Review, Paid, Unpaid,
    Exceptions, Reversed). Split view: transaction list on the left,
    transaction detail on the right (amount, type badge, actual payment
    timestamp, source reference, matched case, ownership timeline with the
    matched interval highlighted, attributed owner, attribution status).
-   Paid / Unpaid decision buttons with confirmation; bulk decisions for a
    selection with a summary of the exact DAC/ECS/SPECIAL totals being
    decided; keyboard shortcuts for speed.
-   Attribution exceptions queue with the reason (no ownership interval,
    missing timestamp, ambiguous interval) and a controlled resolution flow
    that never guesses.
-   Settlement tab: partial-payment cases awaiting a management settlement
    decision, showing paid vs foreclosure amount, and a distinct
    "Confirm full settlement" action.
-   Reversal flow creates a separate linked reversal event.

### Transfers, Rollback, Reports, Employees, Imports, Audit, Settings

-   **Transfers**: Incoming, Outgoing, All (management). Accept/Reject with
    reason. Status stepper per request.
-   **Rollback**: register, assignment dialog, status progression, original
    credit panel clearly labelled "Original collection credit (unchanged)".
-   **Reports**: report gallery grouped by category with search; each report
    has filters, a table, a chart toggle, drill-down, and export. Payment
    reports always render DAC, ECS and SPECIAL as separate columns.
-   **Employees**: table with status, clients, cities, capacity, weight,
    active cases/POS; create/edit drawer; deactivate flow that forces
    handling of that executive's active cases first (reassign or release).
-   **Imports**: history table with status, rows total/valid/error, operator;
    detail page with error report download; shared import wizard (Section 22).
-   **Audit History**: filterable timeline and table (user, action, record,
    date, client), before/after diff viewer, export.
-   **Settings**: tabs for Organization, Clients, Release reasons, Capacity
    and weights, Allocation strategies, Payment type mapping, Import rules,
    Branding (logo and brand color), Security (session timeout, password
    policy), Notifications.

### Employee experience (mobile-first)

-   **Home**: greeting, four compact stat tiles (Active Cases, Active POS,
    DAC, ECS/Special as separate tiles), then action cards: Incoming
    Transfers, Pending Releases, Rollback Cases.
-   **My Cases**: search-first list. On mobile, each case is a card showing
    Agreement ID, customer, bucket and city badges, EMI, POS, latest feedback,
    and one-tap Call / WhatsApp / Add feedback actions. Filters in a bottom
    sheet. Pull-to-refresh. Multi-select to request release or transfer.
-   Case view as a full-screen page on mobile (drawer on desktop) with the same
    tabs, limited to permitted data.
-   **Release / Transfer request** as bottom-sheet forms with mandatory
    reason, remarks and feedback.
-   **Collection**: DAC, ECS and Special in three clearly separated sections
    with month filter and a per-transaction list.

## 20.6 Interaction and UX rules

-   **URL as state:** filters, sort, page, selected tab and open drawer are
    in the URL. Back/forward and refresh restore exactly the same view.
-   **Filter persistence** while drilling in and returning, as required in
    Section 16.
-   **Financial and ownership writes are never optimistic.** Show a pending
    state until the server confirms. Non-financial UI (column prefs, saved
    views) may be optimistic.
-   **Double-submit protection** on every mutation, plus server-side
    idempotency keys for allocation, payment decisions and imports.
-   **Concurrency feedback:** if another manager changed a record, show a
    non-blocking banner "This case changed. Refresh to see the latest" instead
    of silently overwriting.
-   **Long operations** (imports, large allocations, exports) run as tracked
    jobs with a progress bar, ability to leave the page, and a notification on
    completion.
-   **Error messages** are human and specific ("Agreement ID 187329802 is
    already owned by Rahul Verma"), never raw SQL or stack traces; each
    includes a request ID.
-   **Undo** only for reversible, non-financial UI actions. Financial and
    ownership actions are corrected through explicit controlled workflows.
-   **Keyboard-first for managers:** shortcuts help overlay on `?`.
-   **Inline help:** info tooltips on every KPI definition (e.g. "POS = sum of
    principal outstanding of unique matching cases").
-   **First-run onboarding checklist** for new organizations: create client,
    add executives, import master allocation, set capacity, first assignment.
-   **Permission-aware UI:** controls the user cannot use are hidden (or
    disabled with an explanation) but the backend is the real gate.

## 20.7 Responsive behavior

-   Breakpoints: 360, 640, 768, 1024, 1280, 1536.
-   Below 1024 px the sidebar becomes an overlay drawer; below 768 px the
    employee app uses a bottom tab bar (Home, My Cases, Transfers, Releases,
    More).
-   Management tables on mobile degrade to stacked cards for the main
    registers, with a "table view" toggle where horizontal scroll is
    unavoidable.
-   Minimum touch target 44 x 44 px. Safe-area padding on notched devices.
-   No horizontal page scroll at any width from 360 px up.
-   Allocation wizard and Payments workbench are usable on tablet; on phone
    they show a read-only summary with a clear "continue on a larger screen"
    note for heavy configuration steps (decisions and approvals remain
    possible).

## 20.8 Accessibility, localization and quality

-   WCAG 2.2 AA: contrast, focus rings (2 px brand outline), visible keyboard
    focus, ARIA roles for grids, dialogs and tabs, focus trapping in modals,
    screen-reader labels for icon buttons, status never conveyed by color
    alone.
-   Localization-ready: English by default, Hindi language pack for the
    employee app first (labels, validation, empty states). All strings in
    translation files; numbers and dates formatted via `Intl`.
-   Performance budgets: first contentful paint under 2 s on a mid-range phone
    over 4G, JS initial bundle under 250 KB gzipped via route-level code
    splitting, table interactions under 100 ms perceived, dashboard queries
    under 1.5 s for 100k cases (with proper indexes and aggregation tables
    where justified).
-   Visual consistency check: no more than two font sizes per card, one icon
    set, one border style, one radius per component class.

------------------------------------------------------------------------

# 21. SEARCH AND FILTERING

Global search should support:

-   Agreement ID.
-   Customer name.
-   Mobile number.
-   Executive name.
-   Client.

Apply permission and organization scope before returning results.

Provide advanced filters and saved filters.

Do not load the entire case database into the browser.

Use server-side pagination, sorting and filtering.

Provide a clear active-filter indicator and Reset Filters action.

------------------------------------------------------------------------

# 22. IMPORT AND RECONCILIATION ENGINE

Build reusable import infrastructure.

Every import must support:

1.  File validation.
2.  Column mapping.
3.  Data preview.
4.  Duplicate detection.
5.  Validation.
6.  Error report.
7.  Explicit confirmation.
8.  Transactional processing.
9.  Import history.
10. Audit trail.

Support Excel/CSV master allocation and payment imports.

## Master Allocation import

-   Match using Agreement ID + client + organization.
-   Insert new cases where appropriate.
-   Update permitted case attributes.
-   Preserve historical ownership.
-   Preserve attribute history.
-   Identify duplicate Agreement IDs.
-   Report missing fields.

## Payment import

-   Match Agreement ID.
-   Parse amount accurately.
-   Parse actual payment date and time.
-   Map payment type.
-   Preserve source reference.
-   Require management Paid/Unpaid decision.
-   Identify duplicates.
-   Resolve ownership by actual payment timestamp.
-   Flag attribution exceptions.
-   Never guess missing information.

Do not silently convert invalid dates or amounts.

------------------------------------------------------------------------

# 23. AUDIT AND SECURITY

Every important action must be auditable.

Record:

-   User.
-   Role.
-   Organization.
-   Client.
-   Action.
-   Record ID.
-   Before value.
-   After value.
-   Timestamp.
-   IP address where appropriate.
-   Request reference.

Security requirements:

-   Password hashing using PHP password_hash.
-   Secure authentication.
-   Session expiration.
-   CSRF protection.
-   XSS protection.
-   SQL injection prevention.
-   Rate limiting.
-   Authorization checks on every API endpoint.
-   File type and size validation.
-   Safe upload storage outside public web root where possible.
-   No exposed secrets in frontend code.
-   HTTPS.
-   Secure environment configuration.
-   Backups and restoration procedures.

Never trust frontend permissions.

All financial and ownership rules must be enforced by the backend.

------------------------------------------------------------------------

# 24. PERFORMANCE AND RELIABILITY

The application must handle thousands of cases and hundreds of columns
in source spreadsheets without loading everything into memory
unnecessarily.

Use:

-   Database indexes.
-   Server-side pagination.
-   Efficient aggregation queries.
-   Batch inserts and updates.
-   Streaming or chunked import processing where appropriate.
-   Proper query optimization.
-   Caching only where safe.
-   Cache invalidation after financial or allocation changes.

Avoid N+1 database queries.

Avoid repeated POS aggregation over payment joins.

Build dashboard queries around unique case records and separately
aggregated payment records.

Ensure allocation operations remain safe under simultaneous management
activity.

------------------------------------------------------------------------

# 25. API ARCHITECTURE

Create versioned REST endpoints.

Suggested groups:

`/api/v1/auth/*`

`/api/v1/organizations/*`

`/api/v1/clients/*`

`/api/v1/users/*`

`/api/v1/cases/*`

`/api/v1/ownership/*`

`/api/v1/allocations/*`

`/api/v1/allocation-strategies/*`

`/api/v1/releases/*`

`/api/v1/transfers/*`

`/api/v1/payments/*`

`/api/v1/settlements/*`

`/api/v1/rollback/*`

`/api/v1/dashboard/*`

`/api/v1/reports/*`

`/api/v1/imports/*`

`/api/v1/audit/*`

Provide request/response examples and consistent error handling.

All endpoints must enforce role and client permissions.

------------------------------------------------------------------------

# 26. FINANCIAL AND REPORTING RECONCILIATION

These rules are mandatory.

## POS

For any selected case category:

`POS = SUM(principal_outstanding of unique matching cases)`

Never calculate POS by summing joined payment rows.

## Portfolio

For the same case population:

`Total Cases = Assigned + Unassigned`

Subject to clearly separated settled, restricted and rollback statuses
according to the defined portfolio scope.

## Settlement

Do not automatically classify every case with a payment as settled.

Partial payments remain distinct from full case settlement.

## DAC

`Employee DAC Collection = SUM(confirmed Paid DAC transactions attributed to that employee)`

ECS and SPECIAL must not enter this total.

## Payment attribution

Every payment must be attributed using the actual payment timestamp and
historical ownership interval.

If attribution cannot be proven, classify it as an exception.

## Reporting completeness

Provide explicit Pending, Unknown and Restricted categories where data
is incomplete.

Never hide records merely to make totals reconcile.

------------------------------------------------------------------------

# 27. AUTOMATED TESTING

Build automated tests before production deployment.

Required test categories:

## Ownership tests

-   Initial assignment.
-   Reassignment.
-   Exact transfer timestamp.
-   Ownership interval overlap prevention.
-   Concurrent assignment.
-   Released case reassignment.
-   Historical ownership preservation.

## Payment tests

-   DAC Paid.
-   DAC Unpaid.
-   ECS Paid.
-   Special Paid.
-   Multiple payments for one case.
-   Payments attributed to different historical owners.
-   Missing payment timestamp.
-   Missing ownership interval.
-   Duplicate payment import.
-   Reversal.
-   Partial payment versus full settlement.

## Allocation tests

-   Equal distribution.
-   Round Robin.
-   ABC percentage.
-   Lower/Middle/Upper split.
-   POS-balanced distribution.
-   Weighted distribution.
-   Random shuffle reproducibility.
-   Bucket-wise allocation.
-   City-wise allocation.
-   Capacity constraints.
-   Custom allocation.
-   Hybrid allocation.
-   Atomic batch failure.

## Release tests

-   Employee release request.
-   Management approval.
-   Management rejection.
-   Ready-to-Assign transition.
-   Historical owner preservation.
-   Restricted case exclusion.

## Security tests

-   Employee cannot access another employee's cases.
-   Employee cannot approve own release.
-   Unauthorized client access blocked.
-   Financial changes rejected for employees.
-   API authorization enforced.

## Reporting tests

-   POS not double-counted.
-   Unique case counts.
-   DAC calculation accuracy.
-   ECS and Special exclusion.
-   Paid/Unpaid reconciliation.
-   Dashboard drill-down matches source records.

Provide a test report and clear pass/fail results.

------------------------------------------------------------------------

# 28. DEVELOPMENT PHASES

Develop the application in controlled phases.

## Phase 1 --- Foundation

-   Project structure.
-   Database design.
-   Authentication.
-   Two-role permissions.
-   Organization and client architecture.
-   Employee management.

## Phase 2 --- Case Management

-   Master allocation import.
-   Case register.
-   Search and filters.
-   Case details.
-   Ownership history.

## Phase 3 --- Allocation Engine

-   Manual assignment.
-   Bulk Excel assignment.
-   Bulk paste assignment.
-   Equal distribution.
-   Round Robin.
-   ABC ratios.
-   Lower/Middle/Upper.
-   POS balancing.
-   Weighted allocation.
-   Random shuffle.
-   Bucket and city allocation.
-   Custom and hybrid allocation.
-   Preview and confirmation.
-   Allocation audit.

## Phase 4 --- Release and Transfer

-   Release requests.
-   Management approvals.
-   Ready-to-Assign pool.
-   Shuffle workflow.
-   Transfer requests.
-   Transfer acceptance.

## Phase 5 --- Payments

-   Payment import.
-   Reconciliation.
-   Paid/Unpaid decisions.
-   Ownership-based attribution.
-   DAC/ECS/Special reporting.
-   Financial exception handling.
-   Settlement confirmation.

## Phase 6 --- Rollback

-   Rollback register.
-   Rollback assignments.
-   Rollback history.
-   Financial reversal support.

## Phase 7 --- Intelligence and Reporting

-   Management dashboard.
-   Employee dashboard.
-   Dynamic filters.
-   Drill-down reports.
-   Executive intelligence.
-   Workload balancing.
-   Collection analytics.

## Phase 8 --- Production Readiness

-   Security audit.
-   Performance testing.
-   Financial reconciliation.
-   Backup and restoration.
-   Deployment.
-   Documentation.
-   User acceptance testing.

Do not build all modules as disconnected mockups.

**Every phase delivers backend, database, API and the finished enterprise
UI for its modules together** (design system and app shell in Phase 1).
A phase is accepted only after the Section 36 quality gate evidence is
produced and the Feature Traceability Matrix is updated.

Each phase must use the same database, API architecture and business
rules.

------------------------------------------------------------------------

# 29. DEPLOYMENT AND DOCUMENTATION

Deliver:

1.  Complete source code.
2.  Database schema.
3.  SQL migration scripts.
4.  Seed scripts.
5.  API documentation.
6.  Installation guide.
7.  Hostinger deployment guide.
8.  Environment configuration example.
9.  Backup and restore guide.
10. Admin manual.
11. Employee manual.
12. Automated test report.

Include a secure first-admin setup process.

Do not hardcode production credentials.

Provide clear instructions for importing the first master allocation
file and creating employee accounts.

------------------------------------------------------------------------

# 30. FINAL ACCEPTANCE CRITERIA

The application is not complete until all the following work with real
data:

-   Management can create clients and employees.
-   Management can import master allocation.
-   Cases are stored uniquely.
-   Management can assign cases individually or in bulk.
-   Excel and bulk paste assignments work.
-   All requested distribution algorithms work.
-   Allocation previews accurately predict the committed result.
-   Allocation batches are atomic.
-   Previous ownership history is preserved.
-   Employees can request release.
-   Management can approve or reject release.
-   Approved cases enter Ready to Assign.
-   Management can shuffle and redistribute released cases.
-   Transfer requests work.
-   Payment imports reconcile correctly.
-   Paid/Unpaid decisions are transaction-level.
-   Payment attribution uses historical ownership.
-   DAC, ECS and Special remain separate.
-   Partial payments do not automatically settle cases.
-   Full settlement is a separate management decision.
-   Rollback does not change original collection credit.
-   Dashboards use real database aggregations.
-   Every summary metric drills down to exact source records.
-   POS is never double-counted.
-   Reports export accurate filtered data.
-   All actions have audit history.
-   Both desktop and mobile browsers work properly.
-   Automated tests pass.
-   The UI meets the enterprise CRM standard in Section 20 on desktop,
    tablet and phone, in light and dark mode.
-   Every control is wired end to end per Section 31 and appears in the
    Feature Traceability Matrix.
-   All workflow transitions follow the state machines in Section 32.
-   Allocation preview equals committed result for every method, verified
    by automated tests (Section 33.7).
-   Dashboard Reconciliation Check passes on the seeded dataset.
-   Accessibility (axe) shows no serious violations and performance budgets
    in Section 20.8 are met.

------------------------------------------------------------------------

# 31. FUNCTIONAL COMPLETENESS CONTRACT ("NO DEAD UI")

Every visible control must be fully functional end to end. A feature is
**Done** only when all of the following exist and pass:

1.  UI control or screen, with loading, empty, error and success states.
2.  API endpoint with request validation and consistent error format.
3.  Backend authorization (role, organization, client scope).
4.  Business rule enforcement in the backend service layer.
5.  Database transaction and locking where money or ownership is involved.
6.  Audit log entry (before and after values).
7.  Automated test (unit or integration) covering success and the main
    failure path.
8.  Entry in the Feature Traceability Matrix below.

## 31.1 Feature Traceability Matrix (deliverable)

Maintain `/docs/TRACEABILITY.md`, a table with one row per user action:

| Screen | Control | API endpoint | Permission | DB tables written | Audit action | Test ID | Status |
|--------|---------|--------------|------------|-------------------|--------------|---------|--------|

No row may be left as "planned" at release. CI fails if any route in the
frontend router or any button with an `data-action` attribute lacks a row.

## 31.2 Standard API behavior

-   JSON envelope: `{ "ok": true, "data": ..., "meta": { "page", "per_page", "total" } }`
    and `{ "ok": false, "error": { "code", "message", "fields": {..}, "request_id" } }`.
-   Stable error codes (for example `CASE_ALREADY_ASSIGNED`,
    `PREVIEW_STALE`, `CAPACITY_EXCEEDED`, `ATTRIBUTION_UNPROVABLE`,
    `FORBIDDEN_CLIENT_SCOPE`, `DUPLICATE_IMPORT`).
-   HTTP codes: 200, 201, 202 (async job), 400, 401, 403, 404, 409
    (conflict or stale), 422 (validation), 429, 500.
-   Idempotency: all POST endpoints that create batches or financial records
    accept an `Idempotency-Key` header; replaying the same key returns the
    original result and never repeats the action.
-   Pagination: `page`, `per_page` (max 200), `sort`, `order`, and filter
    parameters; totals computed over the full filtered set.
-   Every response carries an `X-Request-Id` that is also stored in the audit
    log.

## 31.3 Background job pattern for shared hosting

Hostinger shared hosting has no queue workers. Implement a `jobs` table and:

-   Chunked processing (for example 500 rows per request) driven by the
    frontend polling `/api/v1/jobs/{id}` and calling `/continue` until done,
    with a cron-triggered `/api/v1/jobs/run` fallback (Hostinger cron every
    minute) to finish abandoned jobs.
-   Each chunk runs in its own transaction; job state is resumable and
    idempotent.
-   Exports above a threshold generate a file in private storage and notify the
    user with a signed, expiring download link.

------------------------------------------------------------------------

# 32. WORKFLOW STATE MACHINES

Implement these as explicit state machines in the backend (a single
transition table per entity). Any transition not listed is rejected with
HTTP 409 and logged.

## 32.1 Case status

| From | To | Trigger | Actor |
|------|----|---------|-------|
| Unassigned | Active | Assignment | Management |
| Active | Release Requested | Release request submitted | Employee |
| Release Requested | Ready to Assign | Release approved | Management |
| Release Requested | Active | Release rejected | Management |
| Release Requested | Active | Request withdrawn | Employee |
| Ready to Assign | Active | Redistributed | Management |
| Active, Ready to Assign, Unassigned | Already Paid | Full settlement confirmed | Management |
| Already Paid | Rollback Assigned | Rollback assignment | Management |
| Rollback Assigned | Rollback Closed | Rollback closed | Management |
| Any non-final | Restricted / Under Review | Restriction applied | Management |
| Restricted / Under Review | Previous state | Restriction lifted | Management |

"Return for clarification" keeps the case in Release Requested with the
request in a `Needs Clarification` sub-state; the employee responds and it
returns to `Pending`.

## 32.2 Release request

`Pending → Approved | Rejected | Needs Clarification → Pending (after
employee reply) | Withdrawn`. Approval and rejection require a management
user different from the requesting employee.

## 32.3 Transfer request

Clarify the ambiguity in Section 14 with a configurable client setting
`transfer_requires_management_approval` (default OFF):

-   OFF: `Pending Recipient → Accepted (ownership changes) | Rejected | Cancelled`.
-   ON: `Pending Recipient → Pending Management → Approved (ownership changes) | Rejected`.
-   Management direct reassignment bypasses both and is recorded as
    `assignment_type = MANAGEMENT_REASSIGN`.
-   A batch transfer is atomic: all cases move or none do. Cases that become
    ineligible while the request is pending cause the whole batch to fail with a
    clear list, and the requester may resubmit without them.

## 32.4 Payment transaction

`Imported (Pending Review) → Paid | Unpaid`. A decision may be changed only by
management through a controlled "Revise decision" flow that stores the
previous decision as history and requires a reason. `Paid → Reversed` happens
only through a separate reversal event. Attribution is computed at import and
frozen; it changes only through the documented exception-resolution flow,
which writes history and never overwrites silently.

## 32.5 Import batch

`Uploaded → Mapped → Validated → Previewed → Confirmed → Processing →
Completed | Completed With Errors | Failed | Cancelled`.

## 32.6 Allocation batch

`Draft → Previewed → Confirmed → Executing → Committed | Failed |
Invalidated`. `Failed` means nothing was assigned. `Invalidated` means the
preview went stale.

------------------------------------------------------------------------

# 33. CONCRETE ALGORITHMS AND DATA-INTEGRITY MECHANISMS

Specify and implement these precisely so behavior is deterministic and
testable.

## 33.1 Deterministic ordering

Whenever a method needs an order, use this canonical sort for cases:
`principal_outstanding DESC, agreement_id ASC`, and for executives
`user_id ASC` unless the user chose a starting executive. Same inputs and
same configuration must always give the same result (except Random Shuffle,
which is reproducible from its stored seed).

## 33.2 Share calculation (ABC, Weighted, Custom)

Use the **largest remainder (Hamilton) method**:

1.  `exact_i = total_cases * share_i`.
2.  `base_i = floor(exact_i)`.
3.  Distribute the remaining `total - sum(base_i)` cases one each to the
    executives with the largest fractional parts; ties broken by `user_id ASC`.
4.  Apply capacity caps afterward; overflow is redistributed to executives
    with remaining capacity using the same rule; if no capacity remains, the
    leftover cases are listed as "Not allocated: capacity" and the batch cannot
    be confirmed unless management explicitly overrides.

Percentages are stored as `DECIMAL(7,4)`; ratio totals must equal 100.0000.

## 33.3 Equal Distribution and Round Robin

-   Equal: Hamilton method with equal weights; remainder given in the executive
    rotation starting at the configured start executive.
-   Round Robin: iterate the sorted cases, assigning to the next eligible
    executive in rotation; skip executives at capacity.

## 33.4 POS-Balanced Distribution

Use the **Longest Processing Time (LPT) greedy** algorithm with improvement:

1.  Sort cases by POS descending.
2.  Assign each case to the eligible executive with the lowest running total
    of `current_active_POS_in_scope + newly_assigned_POS` (configurable
    whether existing workload counts), ties by lower case count, then
    `user_id`.
3.  Post-pass: attempt pairwise swaps between the highest and lowest executive
    while the POS spread decreases (bounded iterations, for example 2,000).
4.  Report final spread and each executive's deviation from the mean.

Case-count balance is a secondary objective via a configurable tolerance
(for example +/- 10 percent).

## 33.5 Lower / Middle / Upper

-   Quantile split: sort by the chosen metric; group sizes are
    `floor(n/3)` with remainder to Middle then Upper; ties on the boundary value
    stay in the same group when "keep ties together" is enabled.
-   Value-range split: management-defined thresholds, validated as
    strictly increasing; cases with null metric go to an explicit
    "Unclassified" group which must be resolved before confirmation.
-   Label in the UI: "Lower / Middle / Upper values of POS", never
    "Good / Bad".

## 33.6 Random Shuffle

-   Seed generated with `random_bytes(16)`, stored on the batch.
-   Deterministic PRNG seeded from it (for example a seeded Fisher-Yates using
    SHA-256 counter mode) so the preview and the commit use the identical
    permutation and a stored seed reproduces the result on any server.

## 33.7 Preview integrity

-   On preview, store `allocation_preview_results` and compute
    `preview_token = HMAC_SHA256(secret, batch_id | sorted(case_id:version) | config_hash)`.
-   Each case has a `row_version` incremented on any ownership, status or lock
    change.
-   On commit: lock all case rows `ORDER BY id` with `SELECT ... FOR UPDATE`
    (consistent lock order to avoid deadlocks), recompute versions, and compare.
    Any mismatch aborts with `PREVIEW_STALE` and returns the changed cases.
-   The commit result must equal the preview exactly; an automated test asserts
    this for every method.

## 33.8 Ownership interval integrity on MySQL

MySQL has no exclusion constraints. Enforce one active owner and
non-overlapping intervals by:

-   A generated column `active_flag = IF(released_at IS NULL, 1, NULL)` with
    `UNIQUE(case_id, active_flag)` so only one open interval per case exists.
-   Always closing the previous interval and opening the new one in the same
    transaction after `SELECT ... FOR UPDATE` on the case row.
-   `released_at >= assigned_at` check constraint, plus a nightly integrity job
    that scans for overlaps, gaps and mismatches with `cases.current_owner_id`
    and reports them on the dashboard.
-   Timestamps stored with microsecond precision (`DATETIME(6)`) in UTC.
-   Ownership history rows are insert-only; protect with database triggers that
    block `DELETE` and block updates except closing `released_at` once.

## 33.9 Payment attribution query (reference)

For each transaction `t` with `payment_ts`:

```sql
SELECT o.id, o.owner_id
FROM case_ownership_history o
WHERE o.case_id = :case_id
  AND o.assigned_at <= :payment_ts
  AND (o.released_at IS NULL OR :payment_ts < o.released_at);
```

-   Exactly one row: attribute, status `ATTRIBUTED`.
-   Zero rows: status `EXCEPTION_NO_OWNER`.
-   More than one row: status `EXCEPTION_AMBIGUOUS` (integrity alert).
-   Missing or unparseable timestamp: `EXCEPTION_NO_TIMESTAMP`.
-   Timezone: parse payment times as Asia/Kolkata unless the file specifies an
    offset, convert to UTC for storage, and store the original raw string.

## 33.10 Duplicate and idempotency rules

-   Payment idempotency key:
    `SHA-256(client_id | agreement_id | payment_ts | amount | payment_type | source_reference)`
    with a unique index; duplicates are reported, not inserted.
-   Master import row hash prevents reprocessing the same unchanged row.
-   File-level hash prevents accidental double upload (warn, allow override by
    management with a reason).

## 33.11 Dashboard aggregation pattern

-   POS and case counts are aggregated from `cases` alone (or a case-level
    status materialization), never from joins to payments.
-   Payment metrics come from a separate aggregate over
    `payment_transactions` joined to `payment_attributions`, then combined with
    case metrics at the application layer by shared dimensions.
-   Pre-aggregated summary tables are allowed only if invalidated in the same
    transaction as the change, with a reconciliation test comparing summary
    to live aggregation.
-   A dashboard **Reconciliation Check** (management only) verifies:
    total = assigned + unassigned + restricted + settled + rollback; and that
    each KPI's drill-down row count equals its card count.

------------------------------------------------------------------------

# 34. HOSTINGER-SPECIFIC IMPLEMENTATION NOTES

-   Single front controller `public/api/index.php` with a lightweight router,
    `.htaccess` rewrites, and PHP-FPM friendly code. Use Composer
    (vendor folder shipped in the release zip) for PhpSpreadsheet,
    a router, and a JWT-free secure cookie session.
-   Cookies: `HttpOnly`, `Secure`, `SameSite=Lax`; CSRF token via double-submit
    header for all mutating requests.
-   Spreadsheet handling: stream CSV with `fgetcsv`; for XLSX use
    PhpSpreadsheet with a chunked read filter, or convert to CSV on upload to
    keep memory low. Honor Hostinger `memory_limit` and `max_execution_time`
    (design chunks to finish under 20 seconds).
-   Private storage directory outside `public_html` for uploads, exports and
    backups; signed URLs for downloads.
-   Provide `deploy.sh` or a documented ZIP-based deployment, a one-click
    `install.php` wizard (database check, migrations, first admin, then
    self-delete or lock), and a health-check endpoint `/api/v1/health`.
-   Cron jobs to document: job runner (every minute), nightly integrity check,
    nightly database backup, session cleanup.
-   Frontend build output copied to `public_html/app/` with long-cache hashed
    assets and SPA fallback rewrite to `index.html`.

------------------------------------------------------------------------

# 35. DEMO ENVIRONMENT AND SEED DATA

Provide a seed script that creates a **clearly labelled Demo organization**
with synthetic, obviously fictional data so the UI can be reviewed with
realistic volume:

-   About 8,000 cases across 3 demo clients, 25 executives, 6 cities, 5
    buckets, 3 months of ownership history, payments of all three types,
    release requests, transfers, rollback items and attribution exceptions.
-   Every screen shows a `DEMO DATA` banner when the organization is flagged
    demo. Demo data can never mix with a production organization and is removed
    by a single command.
-   Seed generator uses a fixed seed so screenshots and tests are repeatable.

------------------------------------------------------------------------

# 36. UI/UX QUALITY GATE AND DELIVERY EVIDENCE

Before each phase is accepted, deliver evidence:

1.  Screenshots of every new screen at 1440, 1024, 768 and 390 px width, in
    light and dark mode, in loading, empty, error and populated states.
2.  Design-system page showing all components and states.
3.  Automated checks in CI: lint, type-check, unit tests, integration tests,
    Playwright end-to-end tests for the critical flows (login, import,
    allocate, release approve, payment decide, drill-down), axe accessibility
    scan with zero serious violations, Lighthouse performance score of 85 or
    higher on desktop and 75 or higher on mobile for key pages.
4.  Updated Feature Traceability Matrix.
5.  Reconciliation report showing dashboard figures equal source-register
    figures on the seeded dataset.
6.  A short UAT script for management and for employees, written in plain
    Hinglish/English steps, so the team can verify the phase themselves.

## UI acceptance checklist (every screen)

-   [ ] Uses design tokens only; no ad hoc colors or fonts.
-   [ ] Loading skeleton, empty state, error state implemented.
-   [ ] Numbers right-aligned, tabular, Indian-formatted.
-   [ ] Statuses use the shared badge with icon and text.
-   [ ] Keyboard accessible with visible focus.
-   [ ] Works at 360 px width with no horizontal page scroll.
-   [ ] Filters and selection reflected in the URL.
-   [ ] Every button wired, permission-checked and audited.
-   [ ] Destructive or financial actions confirm with an impact summary.
-   [ ] No hardcoded business data (clients, cities, buckets, executives).

------------------------------------------------------------------------

## FINAL DEVELOPMENT INSTRUCTION

Build Mahavtaar Intelligent Case Manager as a real, secure, accurate and
scalable business application.

Do not stop after creating the dashboard.

Do not use hardcoded statistics or fake executive names in production.

Do not simulate database operations.

Do not create buttons that do nothing.

Do not ship a screen that looks unfinished: every screen must meet the
enterprise CRM design standard in Section 20.

Do not bypass business rules in frontend code.

Do not silently discard invalid data.

Do not compromise ownership history or financial attribution.

First establish the architecture, database schema, API contracts and
critical business rules. Then implement the modules phase by phase,
testing each module against real database operations.

**The final objective is one intelligent platform where management can
control the entire case portfolio, distribute work using flexible
algorithms, track every ownership change, accurately attribute every
payment, manage released cases, and understand business performance
without depending on manually maintained Excel files.**
