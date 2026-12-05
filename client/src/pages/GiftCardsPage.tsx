import { ArrowRight, ExternalLink } from "lucide-react";
import { Link } from "wouter";
import { GIFT_FACT_ICONS, GiftAmounts, GiftCardArt, useGiftCardUrl, useGiftCardsOn } from "@/components/GiftCards";
import PageMeta from "@/components/PageMeta";
import SiteShell from "@/components/SiteShell";
import { StoreHoursList } from "@/components/StoreHours";
import { Txt } from "@/lib/siteText";

/** Gift cards: sold in store, good with every maker, any amount, never expire. */
export default function GiftCardsPage() {
  const onlineUrl = useGiftCardUrl();
  if (!useGiftCardsOn()) return <SiteShell><PageMeta canonicalPath="/gift-cards" noIndex title="Gift cards" description="Ask about gift cards at The Cannery Marketplace in Gilroy." /><main><section className="page-hero"><div className="site-container page-hero-content"><p className="eyebrow"><Txt k="giftcards.hero.eyebrow" /></p><h1 className="display"><Txt k="giftcards.off.title" /></h1><p><Txt k="giftcards.off.body" /></p><Link className="button-primary" href="/vendors">Explore local makers <ArrowRight size={14} aria-hidden="true" /></Link></div></section></main></SiteShell>;
  return <SiteShell>
    <PageMeta canonicalPath="/gift-cards" title="Gift cards for local Gilroy makers" description="Give a Cannery Marketplace gift card: good with every maker in the store, any amount, and it never expires. Available at our Gilroy marketplace." />
    <main>
      <section className="page-hero"><div className="site-container page-hero-content">
        <p className="eyebrow"><Txt k="giftcards.hero.eyebrow" /></p>
        <h1 className="display"><Txt k="giftcards.hero.title" /></h1>
        <p><Txt k="giftcards.hero.body" /></p>
      </div></section>
      <section className="gift-card-detail"><div className="site-container gift-card-detail-grid">
        <div className="gift-card-showcase"><GiftCardArt amount={25} /><GiftAmounts /></div>
        <div>
          <ul className="gift-facts">{[1, 2, 3].map((n, index) => { const Icon = GIFT_FACT_ICONS[index]; return <li key={n}><Icon size={20} aria-hidden="true" /><div><h2><Txt k={`giftcards.fact${n}.title`} /></h2><p><Txt k={`giftcards.fact${n}.body`} /></p></div></li>; })}</ul>
          <div className="gift-buy">
            <h2 className="display"><Txt k="giftcards.buy.title" /></h2>
            <p><Txt k={onlineUrl ? "giftcards.buy.onlineBody" : "giftcards.buy.body"} /></p>
            <StoreHoursList className="compact-hours" />
            <div className="gift-buy-actions">
              {onlineUrl && <a className="button-primary" href={onlineUrl} target="_blank" rel="noopener noreferrer"><Txt k="giftcards.buy.online" /> <ExternalLink size={14} aria-hidden="true" /></a>}
              <Link className={onlineUrl ? "button-plain" : "button-primary"} href="/contact"><Txt k="giftcards.buy.visit" /> <ArrowRight size={14} aria-hidden="true" /></Link>
            </div>
          </div>
        </div>
      </div></section>
    </main>
  </SiteShell>;
}
