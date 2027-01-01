# Neev CMS: design principles and where everything lives

This is the reference for how the app is built. It answers two questions: **"what is the rule?"** and **"which file do I use or change?"**

The short, enforced version of the rules is in [`AGENTS.md`](../AGENTS.md) (loaded automatically by Claude Code, and pointed to by the Copilot and Cursor rule files). This document is the long version, with the reasons and the file map. If you change a convention, change it here and in `AGENTS.md` in the same commit.

## Contents

1. [The one idea](#1-the-one-idea)
2. ["I need to…" quick map](#2-i-need-to-quick-map)
3. [User interface](#3-user-interface)
4. [Wording: errors, labels, formats](#4-wording-errors-labels-formats)
5. [API routes](#5-api-routes)
6. [Data, money and transactions](#6-data-money-and-transactions)
7. [Security and personal data](#7-security-and-personal-data)
8. [Documents, PDFs and messages](#8-documents-pdfs-and-messages)
9. [Tests and automatic enforcement](#9-tests-and-automatic-enforcement)
10. [Recipes: how to add…](#10-recipes-how-to-add)
11. [Directory map](#11-directory-map)
12. [Things that look reasonable and are not allowed](#12-things-that-look-reasonable-and-are-not-allowed)

---

## 1. The one idea

**Every kind of thing is implemented once, in one named place, and everything else uses it.**

One button, one modal, one error message list, one date formatter, one place that decides who may do what, one place that builds a document's data. When something looks or behaves differently on two screens, that is a bug in the structure, not a styling choice.

The cost of breaking this is paid later and in bulk: a hand-styled button here, a hand-written error message there, and one day a review finds 500 of them. That clean-up is what these rules exist to prevent.

---

## 2. "I need to…" quick map

| I need to… | Use | File |
|---|---|---|
| Show a button / link that looks like a button | `Button`, `ButtonLink` | `src/components/ui/Button.tsx` |
| Put a page's occasional or risky actions (edit, switch, cancel, delete) behind one button, so the everyday buttons stand out: "Manage Sale", "Manage Project" | `ActionMenu label` with `MenuLink`, `MenuItem` (`danger` for what cannot be undone, last) or a component that renders a `MenuItem` with its dialog; the last of the `PageHeader` actions, before a Back button, and only when it has an option. A menu with its own trigger: `useMenu`, `MenuPanel` | `src/components/ui/Menu.tsx` |
| Add a form field with label, hint and error | `TextField`, `SelectField`, `TextareaField`, `CheckboxField`, `RadioGroupField` (one of two or three, as radio buttons), `SwitchField` (on/off, green/red) (bare: `Input`, `Select`, `Textarea`) | `src/components/ui/Field.tsx` |
| Open a dialog | `Modal` | `src/components/ui/Modal.tsx` |
| Tell the user something worked or failed | `useToast()` | `src/components/ui/Toast.tsx` |
| Ask "are you sure?" | `useConfirm()` | `src/components/ui/Toast.tsx` |
| Show an inline message in a page or form | `Alert` | `src/components/ui/Alert.tsx` |
| Show a status (Booked, Paid, Failed…) | `StatusBadge kind="…"` | `src/components/ui/Badge.tsx`, labels/colours in `src/lib/status.ts` |
| Lay out a page | `PageHeader`, `Card`, `CardHeader`, `StatCard` | `src/components/ui/` |
| A "Back to …" button | `BackLink href=…` (on a project's pages `BackToProject`), the **last** of the `PageHeader` actions | `src/components/ui/Button.tsx`, `src/components/projects/BackToProject.tsx` |
| Show a table (stacks into cards on a phone) | `Table`, `Td label="…"`, `EmptyRow` | `src/components/ui/Table.tsx`, `EmptyState.tsx` |
| Filter chips / pagination / tabs / steps | `FilterChips`, `Pagination`, `Tabs` (`Tabs bar`: a bottom bar on a phone), `StepBar` | `src/components/ui/` |
| A mobile / WhatsApp number (starts with +91, any country allowed) | `PhoneField` (bare: `PhoneInput`); check with `normalizePhone`, show with `formatPhone` | `src/components/ui/Field.tsx`, `src/lib/phone.ts` |
| A one-time code, one box per digit (paste finds the code in a whole message; `onValueChange` at full length goes on without a button) | `CodeField`; length, lifetime and `codeFromText` | `src/components/ui/Field.tsx`, `src/lib/one-time-code.ts` |
| Show a validation error where the user is looking | pass `error` to the field, then `scrollToFirstInvalid()`; for a one-off check `highlightField(id)`. A danger `Alert` and the browser's own validation scroll and highlight by themselves | `src/lib/client/forms.ts`, `FormEffects.tsx` |
| Change or read a project's payment plans (milestones + % per sale type and unit type, one default each) | `savePaymentPlan` / `deletePaymentPlan`; rules and labels in `lib/payment-plans.ts` | `src/lib/payment-plan-store.ts`, `src/lib/payment-plans.ts` |
| Company details and partners (a project picks a company; a sale agreement names 2 partners) | `CompanySchema` / `PartnerSchema` / `checkAgreementPartners`; writes through `company-store`; the picker is `AgreementPartnerPicker` | `src/lib/companies.ts`, `src/lib/company-store.ts`, `src/components/sales/AgreementPartnerPicker.tsx` |
| A − / + counter for a small whole number (car parks...) | `Stepper` | `src/components/ui/Stepper.tsx` |
| A unit's floor plan when none is uploaded (the typical 1/2/3 BHK picture in `public/`) | `typicalFloorPlanFile`; the bytes: `readTypicalFloorPlan` | `src/lib/floor-plan.ts`, `src/lib/floor-plan-image.ts` |
| The Customer Portal's tabs (`/portal?tab=…` opens one) | `PORTAL_TABS`, `portalTabOf` | `src/lib/portal/tabs.ts` |
| Field labels on the border / as the placeholder (the new-sale form look) | nothing to do: every `.form-group` (`TextField`, `SelectField`, `TextareaField`, `PhoneField`) does it everywhere; a group that must not float (a file chooser) adds `.form-group-static`; bare `Input`s in tables and toolbars stay compact | `src/styles/components.css` |
| Show "page failed" / "not found" | `ErrorState` | `src/components/ui/ErrorState.tsx` |
| Call our own API from a screen | `fetchJson`, `jsonRequest`, `errorMessage` | `src/lib/client/api.ts` |
| Write a new API route | `route(permission, handler)` | `src/lib/route.ts` |
| Return an error from an API route | `apiError(kind, message?)`, `throw fail(kind, message?)` | `src/lib/api-error.ts`, `src/lib/errors.ts` |
| Word an error message | the house style in `src/lib/errors.ts` | `src/lib/errors.ts` |
| Format a date, number, rupees, "in words" | `formatDate`, `formatRupees`, … | `src/lib/format.ts` |
| Put units (or any text with numbers) in order: SHOP NO 2 before SHOP NO 10, A-504 before A-1001. The database sorts unit numbers as plain text, so sort units with this after reading them | `byUnitNumber`, `compareText` | `src/lib/sort.ts` |
| Add or change a colour, spacing, font size, z-index | a token (a colour needs a value for **both** themes, see §3.3) | `src/styles/tokens.css` |
| Light, Dark or Same as device (remembered in the browser; dark until chosen) | `ThemeSwitch`; for a colour CSS cannot reach (a canvas, a status colour in a `style`) `useTheme()` | `src/components/ui/ThemeSwitch.tsx`, `src/lib/client/theme.ts`, `src/lib/theme.ts` |
| Colour a picture drawn on a canvas (building, car park, construction tower) | `scenePalette(theme)`; status colours from `unitColors(theme)` / `parkingColor(theme, status)` | `src/components/projects/scene-palette.ts`, `src/lib/status.ts` |
| Add a style | a class | `src/styles/` (see §3.3) |
| Decide who may do something | `can(role, permission)`; who may enter a new sale: `mayEnterSale(role, project.saleApproval)` | `src/lib/authz.ts`, `src/lib/roles.ts` |
| Calculate with money | integer paise helpers | `src/lib/money.ts` |
| Charge GST, stamp duty, registration | `computeCharges(pricingFromProject(project), …)` | `src/lib/pricing.ts` |
| What a sale comes to per sq ft of carpet area, and the warning when it is below the project's minimum price (Edit project, Tax and pricing: a rate and an agreement value, for residential and for commercial). It warns and asks, never refuses; a redevelopment sale has no rate, its price is only for the extra area | `ratePerSqft`, `priceAtRate` (the agreement value at a typed rate), `belowMinimum`, `minimumPricesOf` | `src/lib/minimum-price.ts` |
| What a sale costs besides its price (GST, stamp duty, registration, parking, other charges), and which of these differ from the project's standard | `saleCharges` | `src/lib/sales/sale-charges.ts` |
| Write several rows that must succeed together | `transaction(async (tx) => …)` | `src/lib/db.ts` |
| Hide cancelled / deleted sales | `activeSale`, `notDeleted` | `src/lib/soft-delete.ts` |
| Number a sale or receipt | `nextSaleNumber`, `nextReceiptNumber` | `src/lib/numbering.ts` |
| Show or use a PAN / Aadhaar number | `maskedPan`, `maskedAadhaar`, `revealPii` | `src/lib/pii.ts` |
| Build the data for a document | `buildSalePayload` / `buildDemandPayload` / `buildReceiptPayload` | `src/lib/documents/payload.ts` |
| TDS credited against a milestone's principal (a payment of mode `TDS`: no receipt, not cash), and what a payment cleared (`Principal`, `GST`…) | `recordTds`, `tdsLimitOf`; `TDS_MODE`, `isTdsPayment`, `paymentKindLabel` | `src/lib/payments/record-tds.ts`, `src/lib/status.ts` |
| Stamp duty and registration (paid outside the app: never outstanding, never in Record Payment, paid once the agreement date is set) | `isOfflineCharge`; `syncSaleLifecycle` | `src/lib/payment-plans.ts`, `src/lib/sale-lifecycle.ts` |
| Interest on a late demand (daily accrual, what a payment clears first, waiver, the sentence for a letter) | `accrualsThrough`, `standingOfSchedule`, `splitPayment`, `interestPolicyOf`; the ledger: `syncAccruals` | `src/lib/interest.ts`, `src/lib/interest-ledger.ts` |
| A project's parking: its own details (Level, Number, Bay...), its spaces, which are free, and the tags and old text fields built from them; reading an Excel sheet of spaces | `fieldKey`, `slotLabel`, `slotUniqueKey`, `isSlotAvailable`, `legacyParkingTexts`; `claimParkingSlots`; `findBlocks`, `buildSlots` | `src/lib/parking.ts`, `src/lib/parking-sale.ts`, `src/lib/parking-import.ts` |
| The interactive isometric picture (fit, zoom, pan, hover lift, selection and focus rings, arrow-key moves): the Building View and the parking 3D view draw on it; a car park's levels from its parking details (all but the last make the level, basements lowest) | `IsoStage` + an `IsoScene`; `computeParkingLayout`, `drawParkingScene`; `parkingLevels`, `levelRank`; colours `PARKING_COLORS` | `src/components/projects/IsoStage.tsx`, `src/components/parking/parking-draw.ts`, `src/lib/parking.ts`, `src/lib/status.ts` |
| Possession documents: several named templates of one type (Handover letter, Gas NOC...), all made together once a sale is fully paid, downloaded as a .zip | `isMultiTemplateType`, `templateSlot`, `templateLabel`; `possessionReady`; `findActiveTemplates`; `GET /api/sales/[id]/documents/zip` | `src/lib/template-constants.ts`, `src/lib/status.ts`, `src/lib/documents/queries.ts` |
| A demand's status after a payment or TDS (Paid when cleared; an advance on a demand not yet raised stays Upcoming and its balance is billed when the milestone completes; overdue keeps its bucket) | `statusAfterPayment` | `src/lib/status.ts` |
| Flat numbers and the wing: a single-wing project numbers flats 101, 102… (no wing prefix), and one set up with A-101 can drop the prefix | `defaultNumbering`, `stripWingPrefix`; `POST /api/projects/[id]/wings/[wingId]/drop-prefix` | `src/lib/building-structure.ts` |
| A wing as a screen names it: a project set up as single wing (`Project.singleWing`) shows no wing anywhere ("Building", no "Wing A"); switch it with `PUT /api/projects/[id]/structure/mode` | `wingTitle` (never `wingLabel` directly), `residentialWingNames`, `singleWingProblem` | `src/lib/building-structure.ts`, `src/lib/building-create.ts` |
| An amount in words under a figure on a form or summary, so it can be checked ("Rupees Ten Lakh Only") | `<AmountInWords value>`; on a field, `hint={amountInWords(v)}` | `src/components/ui/AmountInWords.tsx`, `src/lib/format.ts` |
| Editing a sale after it was made (administrators: unit, buyers, price, charges, parking, payment plan; paid demands stay settled) | `updateSale`, `SaleEditSchema`; `PUT /api/sales/[id]`; the `/sales/[id]/edit` screen is the new sale form with the sale's values | `src/lib/sales/edit-sale.ts` |
| Approval of new sales, for a project that asks for it (`Project.saleApproval`, Settings, App Developer). `POST /api/sales` decides, never the screen: such a project gets a `SaleRequest` (its form encrypted) that is **not** a sale; approving it runs `createSaleIn`, the same code as any sale | `submitRequest`, `changeRequest`, `approveRequest`, `sendBackRequest`, `rejectRequest`, `withdrawRequest`; `requestsOf(user)` (who sees which); the screens read `listRequests`, `loadRequest` (with `pointsToCheck`: what deserves a second look), `approvalMenu` | `src/lib/sales/sale-request.ts`, `request-form.ts`, `request-changes.ts`, `request-view.ts`, `request-checks.ts` |
| Open something saved in the New Sale form (a sale, or a new sale waiting for approval): its buyers with the PAN and Aadhaar only masked | `editingRequest`, `buyerForForm`, `percentOfPrice` | `src/lib/sales/editing-sale.ts` |
| Make a sale's agreement from a screen: say which payments it will list, and ask first when there are none (never a block) | `useAgreementPayments` (`notice`, `beforeAgreement(make)`, `dialogs`), `receiptsForAgreement` | `src/components/sales/AgreementPayments.tsx`, `src/lib/payments/agreement-payments.ts` |
| Tell the staff about a new sale that waits or was decided (e-mail and WhatsApp, both with a link to it on that server; never a buyer's name) | `noticeWaiting`, `noticeDecided`, called through `afterResponse` | `src/lib/sales/approval-notice.ts` |
| Send someone to sign in and back to the page they asked for (only pages of this app) | `loginPath`, `safeReturnPath` | `src/lib/return-path.ts` |
| A mobile number in an API's input | `zPhone.nullish()` | `src/lib/validate.ts` |
| A link that looks like a button in an e-mail | `emailButton` | `src/lib/html-escape.ts` |
| A unit or parking space on hold for a new sale waiting for approval: anything that sells, edits or deletes one checks this | `OPEN_REQUEST`, `isUnitOnHold`, `freeSlots`; `lockFreeUnit` | `src/lib/sales/holds.ts`, `create-sale.ts` |
| A sale that ends before handover: cancelled, or closed because the buyer switched to another unit of the project (administrators). Both are stored as `CANCELLED`, so `activeSale` leaves them out; `SaleClosure` says which, why, and what goes back to the buyer. Deleting is only for a sale entered by mistake | `cancelSale`, `switchSale`; `POST /api/sales/[id]/cancel`, `/switch`; `SaleClosureCard`, `CancelSaleButton`, the `switching` mode of the New Sale form | `src/lib/sales/close-sale.ts`, `src/components/sales/` |
| What a closed sale shows: its badge, its demands (neither due nor late), what was received, agreed, refunded and left | `shownSaleStatus` (never `sale.status` on a badge), `demandsOfClosedSale`, `paidOnSale`, `refundStanding`, `closureReasonLabel` | `src/lib/sales/closing.ts` |
| A refund to the buyer of a closed sale (principal and GST apart, in parts, never more than was agreed), and which are still to be paid | `recordRefund`, `reverseRefund`, `refundsToPay`; `POST /api/sales/[id]/refunds`, `/api/refunds/[id]/reverse` | `src/lib/payments/refund.ts`, `src/components/sales/Refunds.tsx` |
| Payments carried to the new unit when a buyer switches, and the same worked out for the screen before it is confirmed | `movePayments`, `MOVED_FROM`; `previewSwitch`; both use `spread`, as does `recordReceipt` | `src/lib/payments/move-payments.ts`, `src/lib/sales/switch-preview.ts`, `src/lib/payments/spread.ts` |
| Free a unit and its parking when its sale is deleted or closed | `freeUnitAndParking` | `src/lib/sales/free-unit.ts` |
| Ask for the reason before recorded money is taken back | `ReasonDialog` | `src/components/sales/ReasonDialog.tsx` |
| Whether a sale sends its buyers messages (off for a new sale; the dispatcher holds a message while off) | `setSaleCommunication`, `Sale.commsEnabled`, `SaleCommsSwitch` | `src/lib/sales/sale-comms.ts` |
| Raising demands and queuing their letters (a milestone completed; a date-based plan instalment whose date has come, raised by the daily job) | `raiseMilestoneDemands`, `raiseDemands`, `raiseDatedDemands`, `PaymentSchedule.autoRaise` / `raiseOn` | `src/lib/demand-raising.ts` |
| Creating a project (with the standard other charges) | `createProject` | `src/lib/projects/create-project.ts` |
| Sample projects for a new installation (only while there are none; the installer asks, Settings offers it) | `loadDemoData`, `demoDataAvailable`; `POST /api/cron/demo-data`, `/api/settings/demo-data` | `src/lib/demo-data.ts` |
| Updating an on-prem server from the app (approve in Settings, the daily job installs, result e-mailed; who may approve is `mayApproveUpdates` in `lib/authz.ts`) | `approveUpdate`, `claimUpdate`, `reportUpdate`; `update.sh --approved` | `src/lib/app-update.ts`, `deploy/onprem/update.sh` |
| Work after the answer is sent (dispatching queued messages), safe outside a request | `afterResponse` | `src/lib/after-response.ts` |
| Anything still waiting (Pending messages, quotes left Sending…) sent every 15 minutes | `startBackgroundSweep` / `runBackgroundSweep` | `src/lib/background-sweep.ts` (started in `src/instrumentation.ts`) |
| A project's progress badge (its last completed milestone, in place of the project status) and whether its type is shown (not for Mixed) | `lastCompletedMilestone`, `progressLabel`; `showsProjectType` | `src/lib/milestones.ts`, `src/lib/status.ts` |
| A co-buyer contacted on the same mobile / email as an earlier buyer (messages would go twice): the warning on the sale page and the switch | `duplicateContacts`; `PATCH /api/buyers/[id]` `{ receiveComms }` | `src/lib/buyers.ts`, `src/components/sales/DuplicateContactsAlert.tsx` |
| Recording money received: one amount settles the chosen demand first and the excess goes to the next demands in plan order, on ONE receipt (its payments share the receipt number; an advance on an unraised demand stays Upcoming) | `recordReceipt` (`recordPayment` is the single-demand form), the Record Payment dialog, `POST /api/payments` | `src/lib/payments/record-payment.ts`, `src/components/sales/RecordPaymentModal.tsx` |
| A sale's Payment Summary, part by part (agreement value, GST, other charges, car parking, stamp duty and registration: due, paid, outstanding, not yet due), adding up to the same total as the Sale Details and the Payment Schedule; stamp duty and registration counted as paid outside the app once the agreement is registered | `salePaymentSummary`, `partOfSchedule`, `salePrice` (what the sale costs, part by part), `offlinePaid`, `OFFLINE_CHARGE_NOTE`, `OFFLINE_CHARGE_SHORT_NOTE`, `OFFLINE_CHARGE_STATEMENT_NOTE` | `src/lib/sale-summary.ts` |
| Sale ledger (Statement of Account from booking: demands, grouped receipts, TDS, interest, waivers, A4 PDF and 1-click WhatsApp share via `LEDGER_TEMPLATE`) | `buildSaleLedger`, `ledgerWhatsappRecipients`; `loadSaleForLedger`, `renderSaleLedgerPdf`; `GET /api/documents/preview/ledger`, `POST /api/sales/[id]/ledger/share` | `src/lib/ledger.ts`, `src/lib/ledger-pdf.ts`, `src/app/(admin)/sales/[id]/ledger/page.tsx` |
| Company letterhead for quotations and ledgers (accepts DOCX, PDF, PNG or JPG; DOCX converted once to vector PDF and composited underneath every page with `pdf-lib`) | `prepareLetterheadUpload`, `loadLetterhead`, `applyPdfLetterhead` | `src/lib/letterhead.ts`, `src/app/api/companies/[id]/letterhead/route.ts` |
| The Customer Portal's landing page figures: what to pay now (worked out stage by stage, so an advance never hides a due amount), its split into principal and GST, days left or late, and the agreed price split into paid, due now and later (always adding up in whole rupees; a part no stage carries yet counts as later) | `portalHomeSummary`, `stageAmounts`, `dueInWords` | `src/lib/portal/home-summary.ts`, shown by `src/components/portal/PortalHome.tsx` |
| The Customer Portal's latest updates, and whether the expected completion month is shown | `portalUpdates`, `completionToShow` | `src/lib/portal/updates.ts` |
| The bank accounts a project's buyers pay into, for principal, GST or both (Edit project > Bank accounts, App Developer only, audited; shown under How to pay in the Customer Portal) | `BankAccountsSchema`, `accountsByKind`; `PUT /api/projects/[id]/bank-accounts` | `src/lib/bank-accounts.ts`, `src/components/portal/HowToPay.tsx` |
| Whether a payment is principal (with its late interest) or GST: they go into different accounts, so it is always one or the other | `PAYMENT_KINDS`, `PaymentKind`, `PAYMENT_KIND_LABEL` | `src/lib/status.ts` |
| A buyer's proof of payment (uploaded in the Customer Portal; the office records the payment from it, or refuses it with a reason). Record Payment starts with the amount the portal asked for and the day of the upload | `ProofKindSchema`, `ProofDecisionSchema`, `dueForProof`, `proofDay`; `POST /api/portal/sales/[saleId]/payment-proofs`, `PATCH /api/payment-proofs/[id]`, `proofId` on `POST /api/payments` | `src/lib/payment-proofs.ts`, `src/components/portal/UploadProof.tsx`, `src/components/sales/PaymentProofs.tsx` |
| What an uploaded file really is (PNG, JPG, WebP or PDF, from its first bytes) | `fileTypeOf` | `src/lib/file-type.ts` |
| Tap to call or WhatsApp a saved contact number | `phoneLinks`, `whatsappLink` | `src/lib/phone.ts` |
| A status in a buyer's words (Customer Portal only; office screens keep `sale` / `schedule`) | `<StatusBadge kind="buyerSchedule">`, `<StatusBadge kind="buyerSale">` | `BUYER_SCHEDULE_STATUS`, `BUYER_SALE_STATUS` in `src/lib/status.ts` |
| Customer Portal (`/portal`: isolated `neev_portal_session` cookie + WhatsApp OTP via `PORTAL_OTP_TEMPLATE`, ownership-checked PDFs/files, 1-click WhatsApp + native PDF share, and dual 2D Proposed Render / 3D Isometric Tower construction progress) | `signPortalToken`, `verifyPortalToken`; `getPortalContext`, `portalRoute`; `requestPortalOtp`, `verifyPortalOtp`; `computeConstructionProgress`; `shareFileFromApi` | `src/lib/portal/`, `src/lib/construction-progress.ts`, `src/app/portal/`, `src/app/api/portal/` |
| How many times a buyer has paid (one per receipt that stands; reversed payments and TDS credits left out) | `RECEIVED_PAYMENTS`, `receiptCount` | `src/lib/payments/receipt-count.ts` |
| Taking back a payment entered by mistake (App Developer; the record is kept, the demand status, interest and sale stage are recalculated, an unsent receipt is withdrawn) | `reversePayment`, `POST /api/payments/[id]/reverse`, the Reverse button in `PaymentDetailsModal` | `src/lib/payments/reverse-payment.ts` |
| Weekly payment reminders (every 7 days from the day a demand was raised while anything on it is outstanding; email and WhatsApp with the demand letter, run by the daily job) | `queuePaymentReminders`, `reminderDue`, `demandLetterOf`, `REMINDER_TYPE` | `src/lib/reminders.ts` |
| Which demands one payment settles, in turn (the chosen one, the ones asked for, then the ones to come) | `settlementOrder` | `src/lib/payment-plans.ts` |
| What is still owed on a demand (payments taken off), how many days late it is and its ageing group | `outstandingOf`, `outstandingAmount`, `daysOverdue`, `agingBucket`, `OUTSTANDING_PAYMENTS` | `src/lib/receivables.ts` |
| Money received (principal + GST + late interest; TDS and reversed payments left out; a sale cancelled later still counts, and a payment carried to another unit counts once), refunds paid beside it, and one line per receipt | `MONEY_RECEIVED`, `moneyReceivedIn(projectId)`, `refundsPaidIn(projectId)` (where), `RECEIVED_PARTS` (select), `receivedOf`, `byReceipt`. Never add up `amount` alone: a GST receipt has 0 there. Never take refunds off what was received | `src/lib/payments/received.ts` |
| A figure or list on the main dashboard | the sum in `summary.ts` (no database, tested), the reading in `loadDashboard` (one project or all; only what `dashboardAccess` lets the role see), a list in `ListPanel` | `src/lib/dashboard/`, `src/components/dashboard/` |
| Narrow a page to one project (`?project=…`) | `ProjectFilter` on the page, `chooseProject` on the server, `inProject(href, projectId)` for links that keep it | `src/components/projects/ProjectFilter.tsx`, `src/lib/project-choice.ts`, `src/lib/dashboard/links.ts` |
| Any filter kept in the address | `useAddressFilter` | `src/lib/client/use-address-filter.ts` |
| Demands waiting for management, and the stern reminder sent for one | `listEscalations`; `previewSternReminder`, `sendSternReminder`; `ESCALATION_AFTER_DAYS` (30) | `src/lib/escalations.ts`, `src/lib/stern-reminder.ts` |
| Write a one-line address on two or three lines (letters), or a date as "15th April 2024" | `addressLines`; `formatDateLong` | `src/lib/buyers.ts`, `src/lib/format.ts` |
| A project's other charges (society share money, MCGM charge, legal... due with the last milestone; for every unit or one configuration such as 2BHK only, with or without GST) | `computeOtherCharges`, `chargeTotals`, `DEFAULT_OTHER_CHARGES`, `OTHER_CHARGES_LABEL` | `src/lib/other-charges.ts` |
| Sale agreement PAYABLES (MCGM charge per sq ft, common area charge, fixed amounts) | `agreementPayables` | `src/lib/documents/payables.ts` |
| Move a project to another server (App Developer: one passphrase-locked file out, uploaded in pieces, imported in one transaction). What travels is `TABLES`; what does not is `LEFT_BEHIND` | `exportProject`; `readBundle`, `previewImport`, `importProject`; the file: `writePackage` / `readPackage`; the pieces: `stageChunk` | `src/lib/project-transfer/` |
| Download a file the API answers with | `downloadFromApi` | `src/lib/client/api.ts` |
| Turn HTML into a PDF | `renderHtmlToPdf` | `src/lib/pdf/renderer.ts` |
| The payment schedule in a sale agreement: every stage of the plan with the sale's real booking amount, although the sale keeps the completed stages as one demand (only the agreement; demand letters, receipts and the ledger show the demands) | `agreementSchedule`, `loadPlansForSale` | `src/lib/documents/agreement-schedule.ts`, `src/lib/documents/queries.ts` |
| A sale document's download name ("Project - Unit - Buyer - Sale Agreement.docx") and link; the latest of each kind | `documentFileUrl` / `contentDisposition` / `latestDocuments` | `src/lib/documents/file-name.ts` (served by `api/documents/[id]/file/[name]`) |
| A quote's PDF: made after the answer, one render per quote, readers wait for it | `queueQuotePdf` / `readQuotePdf` / `generateAndSaveQuotePdf` | `src/lib/pdf-generator.ts` |
| Send a quote by email / WhatsApp (now, or queued until its PDF is made) | `sendQuoteNow` / `queueQuoteShare` | `src/lib/quote-share.ts` |
| The app's own address on this machine (fetch its documents without going out and back in) | `internalAppUrl` / `toInternalUrl` | `src/lib/internal-auth.ts` |
| Log something | `logger` | `src/lib/logger.ts` |
| Rate limit an endpoint | `rateLimit` helpers | `src/lib/rate-limit.ts` |
| Colour a chart | chart tokens and helpers | `src/lib/chart-theme.ts` |
| Pass database rows from a server page to a client component | `plain(rows)` | `src/lib/plain.ts` |

If the thing you need is not in this table, search `src/lib` and `src/components/ui` before writing it. If it truly does not exist, add it **there** (and add a row here), not inside the screen that first needed it.

---

## 3. User interface

### 3.1 Principles

- **One component per job.** Screens compose the kit in `src/components/ui/`; they never re-implement it. Import from `@/components/ui` (the barrel `index.ts`), not from individual files.
- **Same thing, same look.** A status, a money amount, a date or an empty table looks identical on every screen because it comes from the same function or component.
- **Phone and tablet are first-class.** Every screen is checked at 390 px (phone), 820 px (tablet) and 1440 px (desktop). No page may scroll sideways (wide tables scroll inside their own box).
- **Server first.** Pages are server components that load data directly. A file is a client component (`'use client'`) only when it needs state, effects or browser APIs. Client files never import the database or `lib/auth`.
- **Accessible by default.** The kit gives labels, `aria-*`, focus handling and keyboard support; a screen that bypasses the kit has to supply all of that itself, which is why bypassing is not allowed.

### 3.2 The UI kit (`src/components/ui/`)

| Component | What it is for | Notes |
|---|---|---|
| `Button`, `ButtonLink` | Every button and button-styled link | Variants `primary` `secondary` `ghost` `danger` `success`; sizes `xs`–`lg`; `loading` shows a spinner and blocks clicks; `type` defaults to `"button"` so it never submits a form by accident. A `ButtonLink` to a file (`/api/…`) is a plain link, so the file is not downloaded before someone asks for it |
| `TextField`, `SelectField`, `TextareaField`, `CheckboxField` | A labelled form control | Connects label, hint and error for screen readers; `error` marks the field invalid. `type="password"` gets the eye button that shows or hides it (`PasswordInput`) |
| `Input`, `Select`, `Textarea` | A bare control | For use inside tables and toolbars |
| `Modal` | Every dialog | Portal, focus trap, Escape to close, scroll lock, becomes a bottom sheet on a phone. Put actions in `footer`; submit a form from the footer with `form="id"` |
| `FeedbackProvider`, `useToast`, `useConfirm` | Result messages and confirmations | Mounted once in `AppShell`. Replaces `alert()` and `confirm()` |
| `Alert` | Inline message (`danger` `warning` `info` `success`) | For things that should stay on the page; use toasts for "it worked/failed" after an action |
| `Badge`, `StatusBadge` | Pills | `StatusBadge` reads label and colour from `lib/status.ts`; kinds: `unit` `sale` `saleRequest` `schedule` `comm` `document` `milestone` `kyc` `project` `projectType` |
| `Card`, `CardHeader` | A panel and its title row | `Card flush` has no padding (for a table that fills the card) |
| `PageHeader` | Page title, subtitle, actions, optional badges (`eyebrow`) | Stacks on a phone |
| `StatCard` | Headline number | `grid grid-stats`: two across on a tablet, one per row on a phone (≤ 480 px); `grid grid-headline` (the dashboard, short amounts) keeps two across on a phone. `href` makes the whole card open the list behind the number; without a `value` its `note` is the headline |
| `FileViewer` | An uploaded picture or PDF beside the form filled in from it (`.viewer-split` puts the two side by side) | A picture can be enlarged; what the browser cannot show leaves a link. A PDF is framed only from an address `next.config.ts` allows (payment proofs) |
| `SplitBar` | One whole split into its parts (price: paid, due now, later) | The bar plus a line per part with its amount and share, so it never relies on colour alone. A part with `href` opens its own list. Tones `late-1` to `late-4` are how late money is, from light to dark |
| `Figure` | A big amount or count outside a `StatCard` | Sized to fit its box; wraps at the commas rather than leaving the card. Never put a large figure in a fixed font size |
| `Table`, `Td`, `EmptyRow`, `EmptyState` | Tables | `Table stack` + `Td label="Column"` turns rows into cards on a phone; `stack="narrow"` also when the table's own box is under 500 px (a half-width card); `stack="tablet"` also up to 1100 px, cards two or three across (a table with many columns of long figures, the Customer Portal's); `label=""` for action cells; `Td lead` for the cell that heads the card (a milestone, a receipt number). In a card, a cell's lines stay one under the other beside its name and a long reference wraps |
| `Tabs`, `FilterChips`, `Pagination`, `StepBar` | Navigation inside a page | `Tabs` scroll sideways when they do not fit. `Tabs bar` (with an `icon` and a one-word `shortLabel` per tab) becomes an app-style bar fixed to the bottom of the screen up to 900 px (phones, tablets upright, narrow windows), for a page whose sections are its main navigation (the Customer Portal); the page leaves room for it, and the layout check fails if anything ends up under it. `StepBar` with more than three steps stacks into a list on a phone |
| `Stepper` | A − / + counter. Not the progress bar (`StepBar`) | |
| `WhatsAppLogo` | The official WhatsApp mark, beside a WhatsApp action | The one brand mark not from lucide; in screens it is reached through `ChannelIcon channel="WHATSAPP"` or used directly on a WhatsApp button. The portal's send-to-myself button is always worded **WhatsApp me** |
| `ErrorState`, `Spinner` | "Failed / not found" panel, loading indicator | |
| `cn` | Joins class names | |

**Icons** come only from `lucide-react` (https://lucide.dev/icons/): `import { Download } from 'lucide-react'`, then `<Download />` beside the words. An icon takes the size and colour of the text around it; an icon with no words beside it needs an `aria-label` on it or on its button. No emoji or symbol characters in screens or emails (a test checks screens). Reuse the icon already used for the same thing; message icons are `ALERT_ICON` in `Alert`, channel icons are `components/comms/ChannelIcon`. The one exception is the WhatsApp mark, `WhatsAppLogo` (lucide has no brand logos).

**Page titles** are shown once, by `TopNav`. `PageHeader` has no title: it carries the page's description, badges and actions.

**Page actions follow the same layout on every page** (a test checks the first two):
- **Back is always `BackLink`** (`BackToProject` on a project's pages): same look, same arrow, same wording ("Back to Sale", "Back to Project"). Never a hand-made `ButtonLink` with "Back to".
- **Back is always the last of the `PageHeader` actions**, so it sits in the top-right corner on every page; the page's own actions (New Template, Record Payment, Reorder…) come before it. A page with only a Back button still gives it to `PageHeader actions`, which puts it in the corner. Not inside a narrow centred column, not on the left. `PageHeader` keeps its actions to the right even when a long description pushes them onto a row of their own (`.page-actions` in `layout.css`); on a phone they stack under the description, left-aligned.
- **Buttons that belong together share one gap.** Put them in one container (`page-actions`, `bv-wings`…) rather than next to each other in two containers, or the gap between the groups is wider than inside them (the Parking button after the wing buttons).
- **A button for something optional shows only when there is something behind it.** The project page shows Tenants only when the project has tenants registered; do not show a button that leads to an empty page and has nothing to add there.

Layout components (the app frame) are in `src/components/layout/`: `AppShell` (frame, toasts, mobile drawer), `Sidebar`, `TopNav`, `AppLogo` (the mark in the sidebar and on the sign-in page; it is `src/app/icon.svg`). The app frame is applied to everything under `src/app/(admin)/` by `src/app/(admin)/layout.tsx`.

### 3.3 CSS: one stylesheet, in layers

Entry point: `src/styles/globals.css`, imported once by `src/app/layout.tsx`. It imports, in this order:

| File | Holds | Rule of thumb |
|---|---|---|
| `src/styles/tokens.css` | Every colour, font, type size (`--text-*`), spacing step (`--space-*`), z-index (`--z-*`), tap size, transition, chart colour | **If a value is used more than once, it is a token.** Change the look here, nowhere else |
| `src/styles/base.css` | Element defaults: `html`, `body`, headings, links, form controls, 16 px inputs on touch | |
| `src/styles/layout.css` | The app frame: sidebar, top bar, page content area, page header | |
| `src/styles/components.css` | Everything that belongs to a component or pattern: buttons, forms, modal, table, badge, alert, toast, tabs, kv-list, step chips, stepper, error state, auth pages… | New component styles go here, under a comment |
| `src/styles/building.css` | The 3D building view, unit table and unit panel (`bv-*` classes) | Feature-specific styles get their own file, imported in `globals.css` |
| `src/styles/utilities.css` | Single-purpose helpers: `flex`, `grid grid-2/3/4/auto/side/stats`, `gap-1…10`, `m*`/`p*` spacing on a 4 px scale, `text-*` size and colour, `font-*`, `truncate`, `border-top`, column widths `col-xs…lg`, `mono`… | Check here before writing a new class |
| `src/styles/responsive.css` | **All** media queries for the shared layout: breakpoints, tablet icon rail, phone drawer, bottom-sheet modal, stacked tables, 44 px touch targets, 16 px inputs | Breakpoints are repeated here as numbers (CSS cannot read variables inside `@media`); change them only here |

**Breakpoints:** `1100px` (tablet: sidebar becomes an icon rail, 4-column grids become 2), `768px` (phone/tablet portrait: drawer navigation, grids go to one column, modals become sheets), `640px` (small phone). Touch devices (`pointer: coarse`) get 44 px targets and 16 px inputs.

**Rules**

- No inline `style={{ … }}` with fixed values. Use a class. An inline style is allowed only for a value computed while rendering (a width from a percentage, a colour from data, a CSS custom property such as `--tint-top`). ESLint enforces this.
- No hex or `rgb()` colours in components (ESLint) or in any stylesheet but `tokens.css` (`tests/ui-conventions.test.ts`). Use `var(--token)`.
- Two themes: `:root` in `tokens.css` is dark (the default), `[data-theme='light']` is light. A new colour token gets a value in both, or, when it is the same on purpose (white paper, a label on a photo), goes in the last block. `tests/theme.test.ts` fails when a light value is missing or light text is below 4.5:1. Name a token for its job, never for its look ("hover border", not "white 12 %").
- A label on a photo or floor plan uses the `--on-image-*` tokens, never `--text-*`: its backing stays dark in both themes.
- No `<style>` / styled-jsx blocks in components. Put CSS in `src/styles`.
- Do not change the look of a shared component for one screen. Add a variant or a prop to the component, or a class that composes with it.
- Fonts are self-hosted (`@fontsource-variable/inter`, `@fontsource-variable/plus-jakarta-sans`, imported in `src/app/layout.tsx`). Nothing is loaded from Google, which also keeps the Content-Security-Policy tight.
- Charts (recharts) take colours from `src/lib/chart-theme.ts` (`CHART_COLORS`, `AGING_TONE_COLOR`, tooltip styles), which point at the `--chart-*` tokens.

### 3.4 Responsive checklist (every new screen)

1. Use `PageHeader`, `Card`, `Table stack` and the grid utilities: they already collapse correctly.
2. Give every `Td` a `label`.
3. Never set a fixed pixel width on something that holds user content.
4. Run the visual check (§9) and look at the phone and tablet screenshots, not only the overflow report.

---

## 4. Wording: errors, labels, formats

### 4.1 Error messages

All error wording lives in **`src/lib/errors.ts`**:

- `ERROR_KINDS`: one standard message and HTTP status per kind of failure: `unauthorized` (401), `forbidden` (403), `invalid` (400), `notFound` (404), `conflict` (409), `tooManyRequests` (429), `server` (500), `unavailable` (503).
- `notFoundMessage('Sale')` gives "Sale not found". `plural(n, 'unit')` gives "1 unit" / "3 units".
- `kindForStatus(status)` maps a status back to a kind. `fail(kind, message?)` creates an error you `throw` inside a `route()` handler.

**House style for any message a person can read** (API responses, toasts, form errors, empty states):

- Plain words, sentence case: "Choose a unit", not "unitId required".
- Say what to do, not what the code complained about.
- No full stop at the end. (`apiError` strips a trailing one, so the API cannot drift.)
- **Say what the person reading it can do.** A screen open to several roles must not tell someone to do what their login cannot ("turn it on", "Add payment plans"). Choose the words, and any button beside them, with `can(role, permission)`: the instruction for whoever may do it, "Ask an administrator to …" (or "Ask an App Developer to …", for what only they may do) for everyone else. A button or link the login would be refused is not shown: `can(role, permission)` for an action, `canAccessPath` for a page, `canOpenFile` for a file or generated document (`tests/role-messages.test.tsx`).
- **The role `SUPER_ADMIN` is called "App Developer"** (`ROLE_LABELS`) wherever a person can read it. "Super Admin" appears only in code comments and identifiers.
- Never include internals: SQL, stack traces, file paths, field names, `err.message` of an unexpected error.
- Specific, business-rule messages (for example "This unit was just booked by someone else. Choose another unit") are fine and encouraged; write them at the place that knows the reason, and pass them through `apiError(kind, message)` or `throw fail(kind, message)`.

### 4.2 How an error travels

```
route handler throws / returns          → apiError(kind, message)      src/lib/api-error.ts   (body is always { error: string, … })
unexpected exception in route()         → apiServerError(err, context) logs it, answers with the generic server message
browser: fetchJson()                    → throws ApiError(message)      src/lib/client/api.ts  (also covers "could not reach the server")
screen: catch (err)                     → toast.error(errorMessage(err)) or <Alert>{errorMessage(err)}</Alert>
a whole page crashes                    → src/app/(admin)/error.tsx, src/app/error.tsx, src/app/global-error.tsx
a record does not exist                 → notFound() → src/app/(admin)/not-found.tsx
```

Validation messages come from the schema itself (zod), worded for people: `z.string().min(1, 'Enter a name')`. A bare type error is turned into "Amount is not valid" / "Schedule id is required" by `firstMessage` in `src/lib/validate.ts`.

### 4.3 Status labels and colours

`src/lib/status.ts` is the only place that says what a status is called and which colour its badge is: `SALE_STATUS`, `UNIT_STATUS`, `SCHEDULE_STATUS`, `COMM_STATUS`, `DOCUMENT_STATUS`, `MILESTONE_STATUS`, `KYC_STATUS`, `PROJECT_STATUS`, `PROJECT_TYPE`, `PAYMENT_MODES`, plus the 3D building colours (`UNIT_COLORS`, `UNIT_COLOR_LEGEND`) and helpers (`isUnsold`, `isSaleable`, `OUTSTANDING_SCHEDULE_STATUSES`…). Screens render `<StatusBadge kind="sale" status={…} />`; they do not map statuses to words or colours themselves. To add a status, add it to the registry.

Other shared vocabularies: roles (`src/lib/roles.ts`), inquiry sources and lost reasons (`src/lib/inquiry-constants.ts`), document types (`src/lib/template-constants.ts`), unit categories and wing labels (`src/lib/building-structure.ts`).

### 4.4 Formatting

`src/lib/format.ts` is the only place that formats: `formatDate` (dd/mm/yyyy), `formatDateTime`, `formatDateShort`, `formatMonthYear`, `formatMonthYearLong`, `formatMonthName`, `formatNumber`, `formatMoney`, `formatRupees`, `formatCurrency` (Indian digit grouping), `formatRupeesCompact` (₹1.20 Cr on headline cards, with the exact amount on hover), `numberToWords`. Do not call `toLocaleString`, `toLocaleDateString` or `Intl.*` anywhere else (a test enforces this). Chart axes use `formatRupeesCompact` too.

---

## 5. API routes

All routes live in `src/app/api/**/route.ts`.

- **Every route checks who is calling.** Use `route(permission, handler)` from `src/lib/route.ts`, or `requireRole(permission)` from `src/lib/guard.ts` in routes with their own shape. Permissions are `any` (signed in), `staff`, `finance` (the money on the dashboard: everyone but Sales), `admin`, `superadmin`; the table of who has which is `PERMISSIONS` in `src/lib/authz.ts`, together with which **pages** each role may open (`PAGE_RULES`, enforced by `src/proxy.ts`). Never compare a role name by hand; use `can(role, permission)`.
- **Public on purpose:** `api/auth/*`, `api/health`, `api/cron/*` (cron secret), `api/webhooks/gupshup` (secret in the address: `GUPSHUP_WEBHOOK_SECRET`), `/uploads/[filename]` (unguessable file names WhatsApp needs to fetch), and the document preview endpoints when called with the internal token (`src/lib/internal-auth.ts`).
- **`route()` does the boilerplate:** permission check, awaited `params`, `body(schema)` (JSON parsed and validated with zod, bad input becomes a 400 with the first problem and per-field details), and one error mapping (`HttpError` → its kind, a domain error with a `status` such as `SaleError` / `PaymentError` → that status, Prisma "not found" → 404, anything else → logged and a generic 500). A handler contains only what the route does.
- **Errors:** only through `apiError` / `fail` (see §4). Never `Response.json({ error: … })`, never `err.message` or a stack trace in a response.
- **Input:** validate with zod (`src/lib/validate.ts` re-exports `z` and `parseBody`). Money, ids and enums are checked before they reach the database.
- **Response shape:** success is `{ success: true, data }` (or the resource), failure is `{ error: string }`. Screens read errors only through `fetchJson`.
- **Rate limits** on endpoints that cost money or can be guessed at (login, password change, KYC extraction, upload, payments): `src/lib/rate-limit.ts`, stored in the database so they hold across instances.
- **Next.js 16 differences:** `params` and `searchParams` are promises (`await props.params`; page props are typed with the generated `PageProps<'/route'>`); the old `middleware` file is `src/proxy.ts`; error boundaries receive `unstable_retry`. When unsure, read `node_modules/next/dist/docs/` first.

---

## 6. Data, money and transactions

- **Schema and migrations.** `prisma/schema.prisma` is the schema; every change needs a migration in `prisma/migrations/` (`npx prisma migrate dev --name what_changed`). CI applies all migrations to an empty database and fails if the result differs from `schema.prisma`. Never edit a migration that has shipped; add a new one. The migration test (`tests/migration-upgrade.int.test.ts`) upgrades a database made by the old `db push` workflow.
- **Money is exact.** Columns are `NUMERIC(15,2)`; `src/lib/money-extension.ts` hands them to the app as plain numbers. Any arithmetic that decides who owes what goes through `src/lib/money.ts` (integer paise: `toPaise`, `round2`, `sumRupees`, `percentOf`), never raw floating point. Aggregates (`_sum`) bypass the extension and return `Decimal`; wrap them in `Number(…)`.
- **Tax and charges are per project.** GST, stamp duty, registration and TDS rates are columns on `Project`; `src/lib/pricing.ts` (`pricingFromProject`, `computeCharges`, `gstOn`) is the only calculator, used by the sale form, quotes and the sale creator. Do not hard-code 5 % or 6 %. Settings are validated by `src/lib/pricing-settings.ts`.
- **Transactions.** Several writes that must succeed together use `transaction(async (tx) => …)` from `src/lib/db.ts`, **never** `prisma.$transaction(async …)`. It writes the audit entries inside the same transaction. (The raw form held one connection while the audit write asked for another, which deadlocked the pool under load; a test enforces this.) Inside a transaction use `tx`, not the global `prisma`.
- **Audit trail.** Writes to `Sale`, `Payment`, `Buyer`, `Document`, `KycDocument` and `Project` are audited automatically by `src/lib/prisma-extension.ts`, with PAN, Aadhaar and secrets masked by `src/lib/redact.ts`. Add a manual entry with `createAuditLog` (`src/lib/audit.ts`) only for business events the extension cannot see (for example "stern reminder approved").
- **Deleting.** Sales, payments and documents are soft-deleted via `softDelete.*` (`src/lib/soft-delete.ts`). **Every query that lists or counts sales uses `where: { sale: activeSale }` / `activeSale`**, so cancelled and deleted sales never leak into dashboards, receivables or exports.
- **One live sale per unit** is enforced by a partial unique index in the database, and `src/lib/sales/create-sale.ts` locks the unit row before checking. Sale and receipt numbers come from `number_sequences` (`src/lib/numbering.ts`): gap-free, concurrency-safe, no `max()+1`.
- **Sale status** is derived, not typed: `src/lib/sale-lifecycle.ts` (`deriveSaleStatus`, `syncSaleLifecycle`) from dates and payments.
- **Moving a project to another server** (`src/lib/project-transfer/`, App Developer). Ids and stored-file keys are kept as they are, so nothing needs rewriting; the company is matched by name; users by e-mail. The columns that travel come from `schema.prisma` itself, and `tests/project-transfer.test.ts` fails when a table is in neither `TABLES` (moves) nor `LEFT_BEHIND` (stays, with the reason), so **a new table has to be decided on**. Messages are never copied (a queued one would be sent again). The import writes only the files the records point at, inside the storage area, and its records in one `transaction(…, { audit: false })` with a single audit entry of its own. The file is read and written piece by piece (frames of 1 MiB), and uploaded in 5 MB pieces because every request passes the proxy, which buffers only the first 10 MB of a body.
- **Server to client.** Rows from the money-converting client carry a hidden symbol React refuses to serialise; pass them to a client component through `plain(rows)` (`src/lib/plain.ts`).
- **Counting and paging.** A list that can grow without bound is paginated on the server (see the audit and communications APIs). Do not `findMany()` everything into a table.

---

## 7. Security and personal data

- **Sessions.** `src/lib/auth.ts` (NextAuth, JWT). A token carries a `tokenVersion`; changing a password, role or active flag bumps it and every open session ends (`src/lib/session-token.ts`). Passwords: rules in `src/lib/password-rules.ts` (shown to users from the same constant), hashing in `src/lib/password.ts`. Login is rate limited.
- **PAN and Aadhaar** are encrypted at rest (AES-256-GCM, `PII_ENCRYPTION_KEY`) by a Prisma extension, so a database copy or backup shows `enc:v1:…`. The one place they leave the database in the clear is a project export file, which is itself encrypted with the App Developer's passphrase (AES-256-GCM, scrypt) because the other server has a different key; the importing server encrypts them again with its own. Screens call `maskedPan` / `maskedAadhaar`; only document generation calls `revealPii`. Never select these columns into a response, a log line or a report. Details and the conversion script: `src/lib/pii.ts`, `src/lib/pii-migration.ts`, `scripts/encrypt-pii.ts` (`npm run db:encrypt-pii`).
- **Erasure on request** (DPDP Act): `src/lib/dpdp-compliance.ts`, reachable by an App Developer from the sale page and `POST /api/buyers/[id]/anonymize`. It keeps the sale and payments, removes the person.
- **Escape everything that becomes HTML.** `src/lib/html-escape.ts` (`escapeHtml`), used by the template engine, the email builder and the quote PDF. Text typed by a user must never be concatenated into HTML unescaped.
- **PDFs** are produced only by `src/lib/pdf/renderer.ts`: one shared Chromium, at most three pages at once, JavaScript off, and only `data:` URLs and public `https` images, fonts and styles may load (never `file://`, `http://` or an internal address). Do not launch Puppeteer anywhere else.
- **Outgoing documents and messages** fetch attachments only from this app's own origin and send the internal token only there (`src/lib/comms-content.ts`, `src/lib/comms-dispatcher.ts`).
- **Uploads** are checked for type and size (`src/app/api/upload/route.ts`, `src/lib/template-validation.ts`, `src/lib/floor-plan.ts`, `src/lib/payment-proofs.ts`) and stored through `src/lib/storage` (GCS, S3 or local disk; on-prem uses local disk on the `files` volume; one interface, `src/lib/storage/types.ts`). Files are served through `/api/files/[...path]` behind login.
- **Headers and CSP** are set in `next.config.ts`. Fonts are self-hosted so the policy has no third-party font hosts; the API sends no CORS headers (it is called only by this app's own pages).
- **Secrets** are read from the environment; the full list with explanations is `.env.example`, validated at startup by `src/lib/env.ts`. Production refuses to start without `PII_ENCRYPTION_KEY`.
- **Logging** goes through `src/lib/logger.ts` (pino). No `console.*` in application code (ESLint). Never log message bodies, phone numbers in full, tokens or ID numbers.

---

## 8. Documents, PDFs and messages

- **Document data is built once**, in `src/lib/documents/payload.ts`, for sale agreements, demand letters and receipts. If a template needs a new `{{tag}}`: add it to the payload builder **and** to the catalogue in `src/lib/template-tags.ts` (that catalogue drives the "available tags" panel and the warnings when a template uses an unknown tag).
- **Loading** the sale and its relations: `src/lib/documents/queries.ts`. **Rendering** (Word templates filled with `docxtemplater`, HTML templates to PDF, sandboxed HTML preview): `src/lib/documents/render.ts`.
- **Opening and downloading** a generated document goes through `documentFileUrl` (`src/lib/documents/file-name.ts`), never the stored `pdfUrl`: the file is saved as "Project - Unit - Primary buyer - Document", the same name in the office, the customer portal and the possession .zip. Where only one document of a kind matters (the sale page), show `latestDocuments`; the Documents page keeps every version and marks the latest.
- **Routes:** `POST /api/documents/generate` (store a document on a sale), `GET /api/documents/preview/demand-letter` and `/receipt` (what the dispatcher and the preview page fetch).
- **Templates** are per project and per type; one is active at a time (`src/app/(admin)/projects/[id]/templates/`). A new document type is an entry in `TEMPLATE_TYPES` (`src/lib/template-constants.ts`), its tags in `src/lib/template-tags.ts`, a sample in `src/lib/template-sample.ts` and a button on the sale's Documents page; the allotment letter is the plain example.
- **Messages** (email, WhatsApp) are rows in `communication_logs`, built by `buildCommContent` (`src/lib/comms-content.ts`) with structured attachments. `src/lib/comms-dispatcher.ts` sends them: workers claim one message at a time with `FOR UPDATE SKIP LOCKED`, at most two at once, each document is made once per run and fetched on the app's local address, a message that failed three times waits for a manual retry, and one whose worker died is put back after ten minutes. Email transport: `src/lib/email.ts` (`emailConfigured()` says whether it is set up; read it on the server at request time, never through a `NEXT_PUBLIC_` variable, which is fixed when the image is built); WhatsApp: `src/lib/whatsapp.ts` (`whatsappConfigured()`). No button waits for a batch to be sent: routes queue the messages and send them with `afterResponse`, and the background check (`src/lib/background-sweep.ts`) picks up anything left. Gupshup's callback (`/api/webhooks/gupshup`, handled by `handleGupshupEvent` in `src/lib/gupshup-callback.ts`) fills in a WhatsApp row's sent / delivered / read times and answers a message people send to the number once a day (`autoReplyText`); the details window polls `/api/communications/status` while a message is still on its way.
- **Scheduled work:** `GET`/`POST /api/cron/daily` (secret-protected) runs `src/lib/scheduler.ts` (interest, overdue status, escalations) and the weekly payment reminders in `src/lib/reminders.ts`, then dispatches them after answering.

---

## 9. Tests and automatic enforcement

Run these before you consider a change finished (the same checks run in CI, `.github/workflows/ci.yml`):

```powershell
npx tsc --noEmit        # types
npm run lint:ci         # ESLint; the warning count must not go up (see package.json)
npm test                # unit tests; integration tests need a database:
$env:TEST_DATABASE_URL = "postgresql://postgres:<password>@localhost:5432/neev_test?connection_limit=5"
npm run test:db         # integration tests (empties that database's tables, use a disposable one)
```

CI runs the tests with `connection_limit=5` on purpose: a small pool exposes code that holds one connection while waiting for another.

| What | Where | Enforces |
|---|---|---|
| ESLint rules | `eslint.config.mjs` | no `alert`/`confirm`, no `console`, no fixed inline styles, no hex colours in components, the Next.js and TypeScript defaults. `lint:ci` has a **warning ceiling** (`--max-warnings N` in `package.json`): never raise it, lower it when you fix warnings |
| API conventions | `tests/api-conventions.test.ts` | every route uses `apiError`/`route()`, never leaks `err.message`/stack, and checks the caller |
| UI and shared-helper conventions | `tests/ui-conventions.test.ts` | no raw `fetch` in screens, no `<style>` blocks, no database import in components, no hand-built overlays, Back buttons only through `BackLink` and always the last action, formatting only in `format.ts`, transactions only via `transaction()`, role names only via `roles`/`authz`, no raw PAN/Aadhaar on screens |
| Route wrapper and error vocabulary | `tests/route.test.ts` | permission, validation, error mapping |
| Money, pricing, numbering, payments, sales | `tests/money*.test.ts`, `pricing-*.test.ts`, `payments.int.test.ts`, `sales.int.test.ts` | exactness, concurrency, one live sale per unit |
| Documents, PDFs, messages | `tests/documents-payload.test.ts`, `pdf-renderer.test.ts`, `dispatcher.int.test.ts`, `comms-content.test.ts` | |
| Personal data | `tests/pii.test.ts`, `pii.int.test.ts`, `dpdp.int.test.ts` | encryption, masking, erasure |
| Migrations | `tests/migration-upgrade.int.test.ts` + CI schema-drift check | the committed migrations give exactly `schema.prisma` and upgrade an old database |

**Looking at the screens:** `scripts/visual-check.mjs` signs in and opens **every screen** (each `page.tsx`; a page with an `[id]` is opened for the first ids linked from its list page) at 320 px (small phone, or a phone with a large text setting), 360, 390, 700 (a narrow window), tablet and desktop size. It saves screenshots and fails on sideways overflow, text that spills out of or is cut off by its own box (`SPILL`), and console errors. CI runs it (job "Screens fit a phone") on an empty database and on the stress data from `scripts/seed-ui-check.ts` (crore figures, long names and emails, three co-buyers, every overdue bucket), and a deploy waits for it. On the stress data it also opens every Customer Portal tab as a buyer (`PORTAL_TOKEN` from `scripts/portal-token.ts`), where nothing may scroll sideways, not even a table or the tabs. To run it locally: a disposable database (its name must contain test, ui, ci or demo), `npx tsx scripts/seed-ui-check.ts users`, then `npx tsx prisma/seed.ts` and `npx tsx scripts/seed-ui-check.ts stress`, start the app, and run the script (usage in its header; it needs a Chromium, `CHROMIUM_PATH`). `THEME=light` checks in the light theme: look at both when you change a colour. The fast part of the same rules (no unbounded `white-space: nowrap`, buttons, fields and card headers that give way, figures through `Figure`) is in `tests/ui-conventions.test.ts`.

**Test helpers:** `tests/helpers/db.ts` (`describeDb`, `resetDb`, `seedProject`), `tests/helpers/global-setup.ts` (applies the migrations to the test database).

---

## 10. Recipes: how to add…

**A screen.** Create `src/app/(admin)/<name>/page.tsx` (server component). Start from `TopNav` + `PageHeader`, put content in `Card`s, lists in `Table stack` with labelled `Td`s, empty states in `EmptyRow`/`EmptyState`. Add it to the sidebar in `src/components/layout/Sidebar.tsx` and, if it needs more than "signed in", a rule in `PAGE_RULES` in `src/lib/authz.ts`. The layout check finds it by itself; run it locally before pushing. If the screen has an `[id]`, its list page must link to it (a link, or a row with `data-href`), or the check cannot open it. If the screen shows data the stress seed does not create, add some to `scripts/seed-ui-check.ts`.

**A form that saves.** Client component using `TextField` etc. Submit with `fetchJson(url, jsonRequest('POST', body))` inside `try/catch`; on success `toast.success(...)` and `router.refresh()` (or navigate); on failure `toast.error(errorMessage(err))` or an `<Alert>` for a form-level message. Use `Button loading={busy}`.

**A confirm-before-delete button.** `const confirm = useConfirm()` then `if (!(await confirm({ title, message, confirmLabel, danger: true }))) return`. See `src/components/sales/DeleteSaleButton.tsx`.

**A dialog.** `{open && <Modal title="…" onClose={…} footer={<>…</>}>…</Modal>}`. See `src/components/projects/CopyTemplateButton.tsx` for a small one.

**An API route.**
```ts
export const POST = route<{ id: string }>('admin', async ({ params, user, body }) => {
  const input = await body(schema)                          // 400 with a readable message if invalid
  const row = await prisma.thing.findUnique({ where: { id: params.id } })
  if (!row) throw fail('notFound', 'Thing not found')
  const saved = await transaction(async (tx) => { /* writes */ })
  return Response.json({ success: true, data: saved })
})
```
Then add the matching client call with `fetchJson`. `tests/api-conventions.test.ts` will fail if you skip the permission check or hand-write an error body.

**A status or label.** Add it to the registry in `src/lib/status.ts` (and the `StatusBadge` kinds in `src/components/ui/Badge.tsx` if it is a new kind). Do not switch on status strings in a screen.

**A colour, size or spacing.** Add a token to `src/styles/tokens.css`, then a class that uses it in `components.css` (or `utilities.css` if it is a single-purpose helper). Never a literal in a component.

**A new feature stylesheet.** Create `src/styles/<feature>.css`, import it in `src/styles/globals.css` between `components.css` and `utilities.css`, and put its phone/tablet rules next to it.

**A database change.** Edit `prisma/schema.prisma`, run `npx prisma migrate dev --name …`, commit the migration, keep `CHECK` constraints and indexes in the SQL. A **new table** also goes into `TABLES` or `LEFT_BEHIND` in `src/lib/project-transfer/tables.ts` (a test fails until it does), and a new column that holds a stored file's URL goes into that table's `files`. If existing rows need converting, write an idempotent script in `scripts/` and register it in the `Dockerfile` as the next `NNN-…` data migration (the on-prem updater runs these once per server).

**An environment variable.** Add it to `.env.example`, `.env.production.example` and `deploy/onprem/.env.onprem.example`, and to `src/lib/env.ts` if the app cannot work without it.

**A document tag.** `src/lib/documents/payload.ts` + `src/lib/template-tags.ts` (+ a case in `tests/documents-payload.test.ts`).

---

## 11. Directory map

```
src/
  app/
    layout.tsx               root layout: fonts, global CSS, viewport
    error.tsx, global-error.tsx, not-found.tsx
    login/, license-expired/ signed-out pages (use .auth-* classes)
    (admin)/                 everything behind login, inside the app frame
      layout.tsx             AppShell (sidebar, top bar, toasts)
      error.tsx, loading.tsx, not-found.tsx
      dashboard/ projects/ sales/ payments/ receivables/ escalations/ reports/
      communications/ users/ audit/ settings/ account/ documents/preview/
    api/                     route.ts files (see §5)
    uploads/[filename]/      public, unguessable copies of files WhatsApp must fetch
  components/
    ui/                      THE KIT (§3.2): never put screen-specific code here
    layout/                  AppShell, Sidebar, TopNav
    projects/ sales/ structure/ comms/ dashboard/
                             screen-specific components, built from the kit
  lib/
    errors.ts api-error.ts route.ts guard.ts validate.ts       errors, routes, validation
    client/api.ts            fetchJson for screens
    authz.ts roles.ts auth.ts session-token.ts password*.ts    who may do what, sessions
    format.ts status.ts chart-theme.ts                          wording and presentation
    money.ts money-extension.ts pricing.ts pricing-settings.ts minimum-price.ts numbering.ts interest.ts sale-summary.ts
    db.ts prisma-extension.ts soft-delete.ts audit.ts redact.ts sale-lifecycle.ts
    pii.ts pii-mask.ts pii-migration.ts dpdp-compliance.ts      personal data
    documents/ pdf/ pdf.ts pdf-generator.ts docx*.ts template-*.ts html-escape.ts
    comms-content.ts comms-dispatcher.ts email.ts whatsapp.ts scheduler.ts
    storage/                 file storage adapters
    project-transfer/        moving a project to another server (export file, import, table list)
    license/                 on-prem licence check
    env.ts logger.ts rate-limit.ts internal-auth.ts deployment-config.ts version.ts plain.ts
  styles/                    the stylesheet (§3.3)
  proxy.ts                   page access, licence gate, auth redirect
prisma/                      schema.prisma, migrations/, seed.ts
scripts/                     one-off and tooling scripts (visual-check, encrypt-pii, migrations of data)
tests/                       vitest (unit and integration), helpers/
deploy/ Dockerfile docker-compose.yml deploy-cloudrun.ps1 DEPLOYMENT_*.md   deployment
.github/workflows/           CI and deploy
docs/                        this file
AGENTS.md CLAUDE.md          rules for AI coding tools (CLAUDE.md imports AGENTS.md)
```

---

## 12. Things that look reasonable and are not allowed

| Tempting | Why not | Instead |
|---|---|---|
| `<button className="btn …">` / `<input className="form-input">` in a screen | Bypasses loading state, type default, labelling | `Button`, `TextField` |
| `style={{ padding: 12, color: '#999' }}` | Cannot change centrally, breaks on phone | a utility class or a new class + token |
| `alert('Saved')`, `window.confirm(...)` | Not styled, blocks, not testable | `useToast`, `useConfirm` |
| `const res = await fetch(...); const json = await res.json(); if (!res.ok) …` | Each copy words errors differently | `fetchJson` |
| `return Response.json({ error: 'Not allowed' }, { status: 403 })` | Wording drifts | `apiError('forbidden')` / `route()` |
| `catch (e) { return Response.json({ error: e.message }) }` | Leaks internals | let `route()` handle it, or `apiServerError` |
| `new Date(x).toLocaleDateString(...)`, `toFixed(2)` on money | Different formats on different screens | `format.ts` |
| `if (role === 'ADMIN' \|\| role === 'SUPER_ADMIN')` | Policy copied into screens; menu and API disagree | `can(role, 'admin')` |
| `sale.agreementValue * 0.05` | Floats, hard-coded rate | `money.ts`, `pricing.ts` |
| `prisma.sale.findMany()` without `activeSale` | Cancelled sales appear in totals | `where: { …, sale: activeSale }` |
| `prisma.$transaction(async tx => …)` | Pool deadlock, audit outside the transaction | `transaction(...)` |
| `{buyer.panNumber}` on a screen | Prints ciphertext (or, if old, a real ID number) | `maskedPan(buyer.panNumber)` |
| `puppeteer.launch()` | A browser per PDF, no sandboxing of the page | `renderHtmlToPdf` |
| `` `<p>${customer.name}</p>` `` in HTML that is emailed or printed | HTML injection | `escapeHtml` |
| New status string compared in a screen | Labels and colours drift | `status.ts` registry |
| A colour/size literal "just this once" | It is never just once | token |
| Raising the lint warning ceiling to get CI green | The ceiling only goes down | fix the warning |
| Editing a shipped migration | Databases already ran it | new migration |
| Adding a package for something `lib/` already does | Two ways to do one thing | use the existing helper; if it is lacking, extend it |
| Deleting a file because it "looks unused" | Some are loaded by convention (`route.ts`, `page.tsx`, `proxy.ts`, `uploads/[filename]`) | check how it is referenced first |
