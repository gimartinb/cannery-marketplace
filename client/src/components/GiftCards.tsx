import { ArrowRight, CalendarCheck, ExternalLink, Gift, Infinity as InfinityIcon, Loader2, Save, Store } from "lucide-react";
import { useEffect, useState } from "react";
import { Link } from "wouter";
import { notifyError, notifySuccess } from "@/lib/notify";
import { Txt, usePlainText } from "@/lib/siteText";
import { trpc } from "@/lib/trpc";
import { giftCardUrlSchema, parseGiftAmounts } from "@shared/giftCards";

/** The online gift card page, when the owners have added one (blank: in store only). */
export function useGiftCardUrl() {
  const { data } = trpc.settings.public.useQuery(undefined, { staleTime: 5 * 60_000 });
  return data?.giftCardUrl ?? "";
}

/** A small illustrated gift card (decorative). */
export function GiftCardArt({ amount }: { amount?: number }) {
  return <div className="gift-card-art" aria-hidden="true">
    <span className="gift-card-brand">The Cannery<small>Marketplace</small></span>
    <Gift size={26} />
    <span className="gift-card-label">Gift card{amount ? <strong>${amount}</strong> : null}</span>
  </div>;
}

/** Amount chips read from the editable "amounts" text. */
export function GiftAmounts() {
  const plain = usePlainText();
  const amounts = parseGiftAmounts(plain("giftcards.amounts.list"));
  if (!amounts.length) return null;
  return <div className="gift-amounts"><h2><Txt k="giftcards.amounts.label" /></h2><ul>{amounts.map((amount) => <li key={amount}>${amount}</li>)}</ul><p><Txt k="giftcards.amounts.any" /></p></div>;
}

/** Home page section that points to the gift card page. */
export function GiftCardBand() {
  return <section className="gift-card-band" aria-labelledby="home-giftcards-title"><div className="site-container gift-card-band-inner">
    <GiftCardArt amount={50} />
    <div><p className="eyebrow"><Txt k="home.giftcards.eyebrow" /></p><h2 className="display" id="home-giftcards-title"><Txt k="home.giftcards.title" /></h2><p><Txt k="home.giftcards.body" /></p>
      <Link className="button-primary" href="/gift-cards"><Txt k="home.giftcards.button" /> <ArrowRight size={15} aria-hidden="true" /></Link></div>
  </div></section>;
}

export const GIFT_FACT_ICONS = [InfinityIcon, Store, CalendarCheck];

/** Owner editor for the online gift card link (Edit pages, Gift cards). */
export function GiftCardLinkEditor() {
  const utils = trpc.useUtils();
  const current = useGiftCardUrl();
  const [url, setUrl] = useState(current);
  const [error, setError] = useState("");
  useEffect(() => { setUrl(current); }, [current]);
  const save = trpc.adminPortal.saveGiftCardUrl.useMutation({ onSuccess: async () => { notifySuccess(url.trim() ? "Online gift card link saved" : "Online link removed", { description: url.trim() ? "The Gift cards page now shows a Buy online button." : "The Gift cards page now says gift cards are sold in store." }); await utils.settings.public.invalidate(); }, onError: (failure) => notifyError(failure, "Link not saved") });
  function submit(event: React.FormEvent) {
    event.preventDefault();
    const parsed = giftCardUrlSchema.safeParse({ url });
    if (!parsed.success) { setError(parsed.error.issues[0]?.message || "Check the link."); return; }
    setError(""); save.mutate(parsed.data);
  }
  return <form className="secure-admin-card site-text-card social-links-editor" onSubmit={submit}>
    <div className="site-text-head"><div><strong>Online gift card link</strong><small>Leave blank while gift cards are sold in store only. When you sell them online (for example through Square), paste that page's link here and a Buy online button appears.</small></div></div>
    <label>Link to buy gift cards online<input value={url} placeholder="https://" onChange={(event) => setUrl(event.target.value)} aria-invalid={error ? true : undefined} />{error && <span className="form-error">{error}</span>}</label>
    <div className="review-actions"><button className="button-primary compact-button" type="submit" disabled={save.isPending}>{save.isPending ? <Loader2 size={13} className="animate-spin" /> : <Save size={13} />} Save link</button>{current && <a className="button-plain compact-button" href={current} target="_blank" rel="noopener noreferrer"><ExternalLink size={13} /> Open it</a>}</div>
  </form>;
}
