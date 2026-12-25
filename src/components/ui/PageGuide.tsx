import { useEffect, useState } from 'react';
import { ArrowLeft, ArrowRight, CheckCircle2, HelpCircle, Sparkles, X } from 'lucide-react';
import type { RoleCode } from '../../types/domain';

interface GuideItem {
  title: string;
  hinglishSummary: string;
  steps: string[];
  clarification: string;
}

const ROUTE_GUIDES: Array<{ match: (path: string) => boolean; guide: GuideItem }> = [
  {
    match: (p) => p === '/',
    guide: {
      title: 'Overview & Master Pivot (कंट्रोल रूम)',
      hinglishSummary:
        'Yahan se poore portfolio ka live snapshot aur Master Pivot Matrix milta hai: kitne cases upload hue, kitne date-wise assign hue, kitne abhi unassigned bache hain, aur kitne Small Cases mein count hue.',
      steps: [
        'Top filters se Client, Assignment status, Bucket ya City select karein.',
        '"Master Pivot & Small Rules" tab par click karke Master Uploaded -> Assigned -> Remaining -> Paid funnel aur Small vs Large breakdown dekhein.',
        'Kisi bhi Pivot row ya POS range par click karke seedhe filtered Cases 360° register khol sakte hain.',
      ],
      clarification:
        'Small Case Rule per client edit karne ke liye Admin -> Clients & Rules -> Edit Client mein jayein.',
    },
  },
  {
    match: (p) => p.startsWith('/imports'),
    guide: {
      title: 'Master Imports & VLOOKUP Enrichment',
      hinglishSummary:
        'Pehli Master Excel/CSV file aapke client ka template set karti hai. Repeat file mein agar kuch columns missing hon to system purana data delete nahi karta, balki "Missing information in the file" clearly dikhata hai.',
      steps: [
        'Mode 1 (Master Allocation Upload): Excel (.xlsx/.xls) ya CSV upload karein. New cases insert honge aur existing cases update honge bina owner ya history badle.',
        'Mode 2 (VLOOKUP Extra Columns): Alag Excel file se Agreement ID match karke Co-borrower, Vehicle/Asset, Address ya custom columns poore DB par ek saath attach karein.',
        'Mapping step mein unmapped custom columns automatically Customer 360° mein save ho jate hain.',
      ],
      clarification:
        'Existing cases ke jo columns repeat file mein missing hain unpar Case 360° mein warning chip dikhega.',
    },
  },
  {
    match: (p) => p.startsWith('/releases'),
    guide: {
      title: 'Releases & Ready Pool (रिलीज़ पाइपलाइन)',
      hinglishSummary:
        'Release ka matlab hai executive is case par kaam nahi kar sakta (paid, wrong city, customer shifted ya manager release). Approved release ke baad case "Ready-to-Assign Pool" mein jata hai.',
      steps: [
        'Executive: Feedback mein "Release" select karke Release Reason chunein ya Case Drawer -> Releases tab se submit karein.',
        'Management Queue tab: Pending requests ko Approve (Ready Pool mein bhejein), Clarify (reason poochein), ya Reject karein.',
        'Ready-to-Assign Pool tab: Released cases ko turant Allocation Wizard mein bhejkar naye executive ko assign karein.',
      ],
      clarification:
        'Confusion Fix: Release ≠ Transfer! Release case ko Pool mein wapas laata hai; Transfer seedha doosre executive ko bhejta hai.',
    },
  },
  {
    match: (p) => p.startsWith('/transfers'),
    guide: {
      title: 'Transfers (Peer Handover & Direct Reassign)',
      hinglishSummary:
        'Transfer ka matlab hai case ek executive se seedhe doosre executive ke paas jana — bina Ready Pool mein daale.',
      steps: [
        'Executive ("+ New Peer Transfer"): Apne active case ko authorized colleague ko bhejein. Recipient ke Accept karte hi (ya Client rule ke mutabik Management approval ke baad) ownership turant shift ho jati hai.',
        'Management ("Mgmt Direct Reassign"): Urgent cases ya slow pending requests par bina delay seedhe executive badal sakte hain.',
        'SLA Alert: 48 ghante se zyada pending peer transfers "Slow" tag ke saath highlight hote hain aur Bell notifications jaate hain.',
      ],
      clarification:
        'Har Direct Reassignment ab Transfer Ledger aur Customer 360° Journey dono mein audit ke saath record hoti hai.',
    },
  },
  {
    match: (p) => p.startsWith('/allocation'),
    guide: {
      title: 'Allocation Wizard & Shuffle History',
      hinglishSummary:
        'Unassigned ya Ready-to-Assign cases ko Equal, Round Robin, POS-Balanced ya Hybrid methods se team mein distribute karein.',
      steps: [
        'Step 1-2: Client, Bucket, City ya Ready Pool select karke target executives aur unki capacity check karein.',
        'Step 3-5: Preview verify karke atomic batch commit karein; date-wise ledger aur Shuffle History tab mein har batch trace rehta hai.',
        'CSV aur Excel (.xlsx/.xls) bulk allocation upload bhi supported hai.',
      ],
      clarification:
        'Already Paid / Confirmed Settled cases accidental reassignment se automatically excluded rehte hain.',
    },
  },
  {
    match: (p) => p.startsWith('/telecalling') || p.startsWith('/my-cases'),
    guide: {
      title: 'Telecalling, Reveal-to-Dial & Break/Idle Tracking',
      hinglishSummary:
        'Customer privacy aur call tracking ke liye numbers masked rehte hain (XXXXXX8910). "Reveal & Dial" dabate hi call timer start hota hai, aur feedback submit karte hi call duration log ho jati hai.',
      steps: [
        'Kaam shuru karne par top bar mein Work Mode "Working" rakhein; break lene par "On Break" reason select karein.',
        '5 minute tak koi activity na hone par system automatically "Idle Mode" mein chala jata hai — Break aur Idle time call-gap se ghataya jata hai.',
        'Main number RNR/Non Contactable hone par REF 1 aur REF 2 feedback bharna zaroori hai.',
      ],
      clarification:
        'Management "Live Team Activity & Call Gaps" tab se sabhi executives ka real-time status aur gap dekh sakti hai.',
    },
  },
  {
    match: (p) => p.startsWith('/cases'),
    guide: {
      title: 'Cases 360° Register & Size Filtering',
      hinglishSummary:
        'Har case ka poora 360° profile — Borrower, Co-borrower, Vehicle/Asset, VLOOKUP custom fields aur chronological Journey ek drawer mein milta hai.',
      steps: [
        'More Filters kholkar "Small Cases Only (Rule)" ya POS Bracket (₹0–10K, ₹10K–25K, ₹25K–50K, ₹50K–1L, ₹1L+) se turant cases sort/filter karein.',
        'Kisi bhi row par click karke Customer 360° aur "360° Journey" timeline tab kholein.',
      ],
      clarification:
        'Missing fields jab repeat upload mein na hon to orange "Missing information in file" badge dikhayi deta hai.',
    },
  },
  {
    match: (p) => p.startsWith('/clients'),
    guide: {
      title: 'Financial Clients & Small Case Rules',
      hinglishSummary:
        'Har Bank/NBFC client ke liye transfer approval rule, bucket targets, aur Small Case threshold (POS Limit & EMI Limit) yahan set hota hai.',
      steps: [
        'Kisi bhi client par click karke "Small Case Auto-Classification Rule" mein Max POS, Max EMI aur AND/OR rule set karein.',
        'Save karte hi Overview Master Pivot aur Cases 360° mein Small Cases automatically count aur tag ho jate hain.',
      ],
      clarification:
        'Client deactivate karne se purana historical audit ya payments delete nahi hote.',
    },
  },
];

const DEFAULT_GUIDE: GuideItem = {
  title: 'Workspace Workflow Guide',
  hinglishSummary:
    'Yeh workspace aapke role ke hisaab se optimized hai. Top bar se client scope switch karein, Work Mode (Working / Break) manage karein, aur Bell notifications se updates dekhein.',
  steps: [
    'Har action audit-logged hai taaki ownership, feedback aur payments ka poora trace rahe.',
    'Release = case Ready Pool mein wapas; Transfer = case seedhe colleague ke paas.',
    'Excel (.xlsx/.xls) aur CSV dono files Imports, Allocation aur Payments mein supported hain.',
  ],
  clarification: 'Kisi bhi doubt ke liye top bar mein "? Guide" button hamesha available hai.',
};

const ROLE_TOURS: Record<'MANAGEMENT' | 'EMPLOYEE', Array<{ title: string; body: string }>> = {
  MANAGEMENT: [
    {
      title: '1. Master Upload, Repeat Files & VLOOKUP',
      body: 'Imports & Enrich mein 1st Excel upload template banati hai. Repeat uploads mein missing columns safely flagged rehte hain bina purana data hataye, aur VLOOKUP tab extra columns poore DB par attach karta hai.',
    },
    {
      title: '2. Small Case Rules & Master Pivot',
      body: 'Clients & Rules mein har bank ke liye Max POS + Max EMI limit set karein. Overview -> Master Pivot aapko Uploaded, Date-wise Assigned, Remaining, Paid aur Small/Large counts ek jagah dikhata hai.',
    },
    {
      title: '3. Releases vs Transfers Clarity',
      body: 'Releases tab sirf un cases ke liye hai jahan executive ne kaam chhoda hai (approve hokar Ready Pool mein jate hain). Transfers tab peer-to-peer handovers aur Management Direct Reassignment track karta hai.',
    },
    {
      title: '4. Live Telecalling & Break/Idle Gaps',
      body: 'Telecalling & Activity -> "Live Team Activity & Call Gaps" par dekh sakte hain ki kaun Working, On Break, ya Auto-Idle hai aur har executive ka average call duration aur work-adjusted gap kya hai.',
    },
  ],
  EMPLOYEE: [
    {
      title: '1. Working / Break Mode Bar',
      body: 'Top bar mein apna status Working ya On Break rakhein. 5 minute tak activity na hone par Auto-Idle lag jata hai — Break aur Idle time aapke fair call-gap calculation se ghataya jata hai.',
    },
    {
      title: '2. Reveal-to-Dial & 3-Contact Calling',
      body: 'Mobile numbers default masked (XXXXXX8910) rehte hain. Call karne ke liye "Reveal & Dial" button dabayein — isse call timer shuru hota hai, aur feedback save karte hi duration log ho jati hai.',
    },
    {
      title: '3. Release vs Transfer (No Confusion)',
      body: 'Case par kaam nahi ho sakta to "Release" choose karein (Management ke Ready Pool mein jayega). Case kisi authorized teammate ko dena hai to "Transfers -> + New Peer Transfer" use karein.',
    },
    {
      title: '4. Customer 360° & Full Journey',
      body: 'Kisi bhi case ko click karke Borrower, Co-borrower, Vehicle/Asset, VLOOKUP fields aur 360° Journey timeline ek jagah dekh sakte hain.',
    },
  ],
};

export function PageGuideButton({ pathname, role }: { pathname: string; role?: RoleCode }) {
  const [open, setOpen] = useState(false);
  const [tourOpen, setTourOpen] = useState(false);
  const [tourStep, setTourStep] = useState(0);

  const matched =
    ROUTE_GUIDES.find((g) => g.match(pathname))?.guide ?? DEFAULT_GUIDE;

  const tourKey = role ? `mahavtaar_guided_tour_v1_${role}` : null;
  const tourSlides = role === 'MANAGEMENT' ? ROLE_TOURS.MANAGEMENT : ROLE_TOURS.EMPLOYEE;

  useEffect(() => {
    if (!tourKey) return;
    if (!localStorage.getItem(tourKey)) {
      setTourStep(0);
      setTourOpen(true);
    }
  }, [tourKey]);

  const dismissTour = () => {
    if (tourKey) localStorage.setItem(tourKey, '1');
    setTourOpen(false);
  };

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        aria-label="Open page workflow guide"
        title="How this page works (Hinglish & Step-by-Step Guide)"
        className="focus-ring min-h-[36px] px-2.5 py-1 inline-flex items-center gap-1.5 rounded-[8px] border border-[var(--border-default)] bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:bg-[var(--bg-subtle)] hover:text-[var(--text-primary)] cursor-pointer text-[12px] font-medium"
      >
        <HelpCircle className="w-3.5 h-3.5 text-[var(--brand-primary)] shrink-0" />
        <span className="hidden md:inline">Guide</span>
      </button>

      {open && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={matched.title}
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/45"
          onClick={() => setOpen(false)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            style={{ boxShadow: 'var(--shadow-overlay)' }}
            className="w-full max-w-[560px] rounded-[12px] border border-[var(--border-default)] bg-[var(--bg-surface)] overflow-hidden"
          >
            <div className="px-5 py-3.5 border-b border-[var(--border-default)] bg-[var(--bg-subtle)] flex items-center justify-between gap-3">
              <div className="flex items-center gap-2">
                <HelpCircle className="w-4 h-4 text-[var(--brand-primary)]" />
                <span className="text-[14px] font-semibold text-[var(--text-primary)]">{matched.title}</span>
              </div>
              <button
                type="button"
                onClick={() => setOpen(false)}
                className="p-1 text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer"
                aria-label="Close guide"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 flex flex-col gap-4 text-[13px]">
              <p className="m-0 text-[var(--text-primary)] leading-relaxed">{matched.hinglishSummary}</p>

              <div className="flex flex-col gap-2">
                <div className="text-[11.5px] font-semibold uppercase tracking-wide text-[var(--text-muted)]">
                  Step-by-Step Workflow
                </div>
                <ol className="m-0 pl-5 flex flex-col gap-1.5 text-[var(--text-secondary)]">
                  {matched.steps.map((s, idx) => (
                    <li key={idx}>{s}</li>
                  ))}
                </ol>
              </div>

              <div className="p-3 rounded-[8px] bg-[var(--brand-tint)]/45 border border-[var(--border-default)] text-[12px] text-[var(--text-primary)]">
                <strong>Quick Tip:</strong> {matched.clarification}
              </div>
            </div>

            <div className="px-5 py-3 border-t border-[var(--border-default)] bg-[var(--bg-canvas)] flex flex-wrap items-center justify-between gap-2">
              <button
                type="button"
                onClick={() => {
                  setOpen(false);
                  setTourStep(0);
                  setTourOpen(true);
                }}
                className="focus-ring px-3 py-1.5 rounded-[6px] border border-[var(--border-default)] bg-[var(--bg-surface)] text-[12px] font-medium text-[var(--brand-primary)] hover:bg-[var(--bg-subtle)] cursor-pointer inline-flex items-center gap-1.5"
              >
                <Sparkles className="w-3.5 h-3.5" /> Start Role Tour ({role ?? 'USER'})
              </button>
              <button
                type="button"
                onClick={() => setOpen(false)}
                className="focus-ring px-4 py-1.5 rounded-[6px] bg-[var(--brand-primary)] text-[var(--brand-on-primary)] text-[12px] font-semibold cursor-pointer"
              >
                Got it
              </button>
            </div>
          </div>
        </div>
      )}

      {tourOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Role Guided Walkthrough"
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/50"
        >
          <div
            style={{ boxShadow: 'var(--shadow-overlay)' }}
            className="w-full max-w-[520px] rounded-[12px] border border-[var(--border-default)] bg-[var(--bg-surface)] overflow-hidden"
          >
            <div className="px-5 py-3.5 border-b border-[var(--border-default)] bg-[var(--brand-tint)]/35 flex items-center justify-between gap-2">
              <span className="text-[13.5px] font-semibold text-[var(--brand-primary)] flex items-center gap-1.5">
                <Sparkles className="w-4 h-4" />
                {role === 'MANAGEMENT' ? 'Management Quick Walkthrough' : 'Executive Quick Walkthrough'} ({tourStep + 1}/{tourSlides.length})
              </span>
              <button
                type="button"
                onClick={dismissTour}
                className="text-[12px] text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer"
              >
                Skip Tour
              </button>
            </div>

            <div className="p-5 flex flex-col gap-3">
              <h3 className="text-[16px] font-semibold text-[var(--text-primary)] m-0">
                {tourSlides[tourStep]?.title}
              </h3>
              <p className="text-[13px] text-[var(--text-secondary)] leading-relaxed m-0">
                {tourSlides[tourStep]?.body}
              </p>
              <div className="flex gap-1.5 pt-2">
                {tourSlides.map((_, idx) => (
                  <span
                    key={idx}
                    className={`h-1.5 flex-1 rounded-full ${
                      idx <= tourStep ? 'bg-[var(--brand-primary)]' : 'bg-[var(--bg-subtle)]'
                    }`}
                  />
                ))}
              </div>
            </div>

            <div className="px-5 py-3 border-t border-[var(--border-default)] bg-[var(--bg-canvas)] flex items-center justify-between">
              <button
                type="button"
                disabled={tourStep === 0}
                onClick={() => setTourStep((s) => Math.max(0, s - 1))}
                className="focus-ring px-3 py-1.5 rounded-[6px] border border-[var(--border-default)] bg-[var(--bg-surface)] text-[12px] font-medium disabled:opacity-40 cursor-pointer inline-flex items-center gap-1"
              >
                <ArrowLeft className="w-3.5 h-3.5" /> Back
              </button>

              {tourStep < tourSlides.length - 1 ? (
                <button
                  type="button"
                  onClick={() => setTourStep((s) => Math.min(tourSlides.length - 1, s + 1))}
                  className="focus-ring px-4 py-1.5 rounded-[6px] bg-[var(--brand-primary)] text-[var(--brand-on-primary)] text-[12px] font-semibold cursor-pointer inline-flex items-center gap-1"
                >
                  Next <ArrowRight className="w-3.5 h-3.5" />
                </button>
              ) : (
                <button
                  type="button"
                  onClick={dismissTour}
                  className="focus-ring px-4 py-1.5 rounded-[6px] bg-[var(--status-ok-bg)] text-[var(--status-ok-fg)] text-[12px] font-semibold cursor-pointer inline-flex items-center gap-1"
                >
                  <CheckCircle2 className="w-3.5 h-3.5" /> Finish Tour
                </button>
              )}
            </div>
          </div>
        </div>
      )}
    </>
  );
}
