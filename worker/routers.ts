import { ownerVendorSchema, reviewDecisionSchema, startListingSchema } from "../shared/vendorProfile";
import { z } from "zod";
import { SITE_IMAGE_SLOT_IDS } from "../shared/siteImageSlots";
import { makerSubmissionSchema } from "../shared/makerListing";
import { APPLICATION_CATEGORIES, applicationSchema, formatApplicationPhone, SALES_CHANNELS } from "../shared/application";
import { TRPCError } from "@trpc/server";
import { deleteSiteImageObject } from "./media";
import {
  bulkImportVendorProfiles, startListingForMaker, listStartedListings, deleteStartedListing, listSiteImages, createVendorSubmission, getPublicVendorProfile, listMakerListings, makerOwnsProfile, freeSlugFor, updateVendorProfileAsOwner, assignListingLogin, bulkUpdateVendorProfiles, deleteVendorProfiles,
  APPLICATION_LIMIT_PER_SOURCE_PER_DAY, countRecentApplications, createApplication, getApplication, deleteApplication, listApplications, setApplicationStatus, startListingFromApplication,
  DIRECTORY_PAGE_SIZES, getSiteSetting, listAllVendorProfiles, listFeaturedVendorProfiles, listPublicVendorCategories, listPublicVendorPage, listVendorSubmissions,
  reviewVendorSubmission, setSiteSetting, setVendorActive, addMakerInvites, listMakerInvites, removeMakerInvite,
  createHighlight, deleteGalleryPhoto, deleteHighlight, getGalleryPhoto, getHighlight, listGalleryPhotos, listHighlights,
  listPublicHighlights, reorderGalleryPhotos, updateGalleryPhoto, updateHighlight,
} from "./db";
import { aiWrite } from "./aiWriting";
import { allApprovedReviews, editReview, addOwnerReview, countRecentReviews, createReview, deleteReview, featuredReviews, listReviewsForOwners, pendingReviewCount, publicListing, REVIEW_LIMIT_PER_SOURCE_PER_DAY, reviewsForMaker, reviewsForMakerEmail, setReviewFeatured, setReviewStatus } from "./reviews";
import { ownerReviewSchema, reviewEditSchema, reviewSubmitSchema } from "../shared/reviews";
import { deleteReviewPhoto } from "./media";
import { parseStoreHours, storeHoursSchema } from "../shared/storeHours";
import { marketplaceSocialSchema, parseMarketplaceSocials } from "../shared/marketplaceSocial";
import { giftCardUrlSchema } from "../shared/giftCards";
import { assertFeaturedRoom, featuredOverview, setFeatured, syncFeaturedHistory, trimFeatured } from "./featured";
import { fixAllListingAddresses, fixListingAddress, redirectFor } from "./listingAddress";
import { addressMatchesName, suggestedAddress } from "../shared/listingAddress";
import { vendorProfiles as vendorProfilesTable, vendorSubmissions as vendorSubmissionsTable } from "../drizzle/schema";
import { eq as eqOp } from "drizzle-orm";
import { addCategory, adoptCategory, deleteCategory, listCategoriesForOwners, listCategoryNames, renameCategory, reorderCategories } from "./categories";
import { EMAIL_DAILY_LIMIT, emailReady, getAutoSend, setAutoSend, listEmailLog, listEmailTemplates, resetEmailTemplate, saveEmailTemplate, sendAutomaticEmail, sendEmail, sentToday } from "./email";
import { AUTO_SEND_TEMPLATES, EMAIL_TEMPLATE_IDS, emailTemplateInput, sendEmailInput } from "../shared/emailTemplates";
import { discardImageDraft, draftOriginalImage, listImageDrafts, previewSiteImages, publishSiteImages, saveImageDraftAlt } from "./siteImages";
import { discardSiteTextDraft, listSiteTextForOwners, previewSiteText, publishedSiteText, publishSiteText, restoreOriginalSiteText, saveSiteTextDraft } from "./siteText";
import { countRecentGiftRequests, createGiftRequest, deleteGiftBox, deleteGiftRequest, getCommerceSettings, GIFT_REQUEST_LIMIT_PER_SOURCE_PER_DAY, listGiftBoxChoices, listGiftBoxes, listGiftRequests, listPublicGiftBoxes, saveGiftBox, setCommerceSettings, squareApiReady, updateGiftRequest } from "./gifts";
import { BRANDING_OPTIONS, commerceSettingsSchema, GIFT_CATEGORIES, GIFT_REQUEST_STATUSES, giftBoxSchema, giftRequestSchema } from "../shared/gifts";
import { runStorageMaintenance, usageSummary } from "./usage";
import { aiWriteSchema } from "../shared/aiWriting";
import { normalizeLink } from "../shared/socialLinks";
import { adminProcedure, mergeRouters, publicProcedure, router, vendorProcedure } from "./trpc";

// A photo uploaded through the dashboard, or a maker's existing photo when a maker is promoted.
const ownerImagePath = z.string().trim().max(700).refine((value) => /^\/(media|manus-storage)\/[A-Za-z0-9._\/-]+$/.test(value) || /^https:\/\/[^\s"'<>]+$/i.test(value), "Upload the photo through the dashboard");
const highlightInput = z.object({
  id: z.number().int().positive().optional(),
  title: z.string().trim().min(2).max(80),
  description: z.string().trim().min(10).max(220),
  category: z.string().trim().min(2).max(60),
  makerSlug: z.string().trim().max(160).nullish(),
  imageUrl: ownerImagePath.nullish(),
  displayOrder: z.number().int().min(0).max(99).default(1),
  startsAt: z.date().nullish(),
  endsAt: z.date().nullish(),
}).refine((value) => !value.startsAt || !value.endsAt || value.endsAt > value.startsAt, { message: "must be after the start date", path: ["endsAt"] });

// Gift cards start on; owners can hide them.
const giftCardsEnabled = async (db: Parameters<typeof getSiteSetting>[0]) => (await getSiteSetting(db, "gift_cards_enabled", "true")) === "true";
const giftBoxesEnabled = async (db: Parameters<typeof getSiteSetting>[0]) => (await getSiteSetting(db, "gift_boxes_enabled", "false")) === "true";

/** A one way fingerprint of the sender's network address, used only to slow down spam. */
async function sourceHash(request: Request) {
  const address = request.headers.get("CF-Connecting-IP") || "local";
  const bytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(`cannery-applications:${address}`));
  return Array.from(new Uint8Array(bytes)).slice(0, 16).map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

const clean = (value: string) => value.trim().replace(/\s+/g, " ");

// Mounted at /api/trpc. Open to everyone.
export const publicRouter = router({
  // The maker application on /apply.
  applications: router({
    submit: publicProcedure.input(applicationSchema).mutation(async ({ ctx, input }) => {
      // Bots fill the hidden field; pretend it worked so they move on.
      if (input.website2) return { id: 0 };
      const hash = await sourceHash(ctx.request);
      if ((await countRecentApplications(ctx.db, hash)) >= APPLICATION_LIMIT_PER_SOURCE_PER_DAY) throw new TRPCError({ code: "TOO_MANY_REQUESTS", message: "We received several applications from this connection today. Please try again tomorrow, or email thecannerymarketplace@gmail.com." });
      const categories = input.categories.filter((item) => (APPLICATION_CATEGORIES as readonly string[]).includes(item)).map((item) => (item === "Other" ? `Other: ${clean(input.categoryOther)}` : item));
      const salesChannels = input.salesChannels.filter((item) => (SALES_CHANNELS as readonly string[]).includes(item)).map((item) => (item === "Other" ? `Other: ${clean(input.salesOther)}` : item));
      const id = await createApplication(ctx.db, {
        businessName: clean(input.businessName), address: clean(input.address), websiteUrl: normalizeLink("website", input.websiteUrl) || null, facebookUrl: normalizeLink("facebook", input.facebookUrl) || null,
        instagramUrl: normalizeLink("instagram", input.instagramUrl) || null, otherSocial: clean(input.otherSocial) || null, tagline: clean(input.tagline), productDescription: input.productDescription.trim(),
        fullName: clean(input.fullName), email: input.email.trim().toLowerCase(), phone: formatApplicationPhone(input), referredBy: clean(input.referredBy),
        categories: JSON.stringify(categories), salesChannels: JSON.stringify(salesChannels), sourceHash: hash,
      });
      await sendAutomaticEmail(ctx.env, ctx.db, "applicationReceived", input.email.trim().toLowerCase(), { firstName: clean(input.fullName).split(" ")[0], business: clean(input.businessName) });
      return { id };
    }),
  }),
  settings: router({
    public: publicProcedure.query(async ({ ctx }) => ({ giftBoxesEnabled: await giftBoxesEnabled(ctx.db), socials: parseMarketplaceSocials(await getSiteSetting(ctx.db, "marketplace_socials", "")), giftCardUrl: await getSiteSetting(ctx.db, "gift_card_url", ""), giftCardsEnabled: await giftCardsEnabled(ctx.db) })),
    // Published site text (only wording the owners changed). Pages also get this in the HTML.
    siteText: publicProcedure.query(({ ctx }) => publishedSiteText(ctx.db)),
    // Store hours, holidays, and special hours (managed in the Store hours tab).
    storeHours: publicProcedure.query(async ({ ctx }) => parseStoreHours(await getSiteSetting(ctx.db, "store_hours", ""))),
  }),
  // Shopper reviews: approved ones are public; new ones wait for an owner.
  reviews: router({
    forMaker: publicProcedure.input(z.object({ slug: z.string().trim().min(1).max(160) })).query(async ({ ctx, input }) => {
      const listing = await publicListing(ctx.db, input.slug);
      return listing?.active ? reviewsForMaker(ctx.db, listing.id) : { summary: { count: 0, average: 0 }, reviews: [] };
    }),
    featured: publicProcedure.query(({ ctx }) => featuredReviews(ctx.db)),
    all: publicProcedure.query(({ ctx }) => allApprovedReviews(ctx.db)),
    googleLink: publicProcedure.query(async ({ ctx }) => ({ url: await getSiteSetting(ctx.db, "google_review_url", "") })),
    submit: publicProcedure.input(reviewSubmitSchema).mutation(async ({ ctx, input }) => {
      if (input.website2) return { id: 0 };
      // No maker means a review of the marketplace itself.
      const listing = input.slug ? await publicListing(ctx.db, input.slug) : null;
      if (input.slug && !listing?.active) throw new TRPCError({ code: "NOT_FOUND", message: "This maker's page is not available right now." });
      const hash = await sourceHash(ctx.request);
      if ((await countRecentReviews(ctx.db, hash)) >= REVIEW_LIMIT_PER_SOURCE_PER_DAY) throw new TRPCError({ code: "TOO_MANY_REQUESTS", message: "We received several reviews from this connection today. Please try again tomorrow." });
      const id = await createReview(ctx.db, {
        profileId: listing?.id ?? null, makerName: listing?.name ?? null, rating: input.rating, body: input.body.trim(), reviewerName: clean(input.reviewerName), reviewerCity: clean(input.reviewerCity) || null,
        email: input.email.trim().toLowerCase() || null, photoUrl: input.photoUrl || null, source: "website", status: "pending", sourceHash: hash,
      });
      return { id };
    }),
  }),
  // Gift boxes and corporate requests. Everything is hidden while gift boxes are turned off.
  gifts: router({
    catalog: publicProcedure.query(async ({ ctx }) => (await giftBoxesEnabled(ctx.db)) ? { enabled: true as const, ...(await listPublicGiftBoxes(ctx.db)) } : { enabled: false as const, providerName: "", pickupNote: "", boxes: [] }),
    boxChoices: publicProcedure.query(async ({ ctx }) => (await giftBoxesEnabled(ctx.db)) ? listGiftBoxChoices(ctx.db) : []),
    requestQuote: publicProcedure.input(giftRequestSchema).mutation(async ({ ctx, input }) => {
      if (input.website2) return { id: 0 };
      if (!(await giftBoxesEnabled(ctx.db))) throw new TRPCError({ code: "FORBIDDEN", message: "Gift requests are paused right now. Please email thecannerymarketplace@gmail.com." });
      const hash = await sourceHash(ctx.request);
      if ((await countRecentGiftRequests(ctx.db, hash)) >= GIFT_REQUEST_LIMIT_PER_SOURCE_PER_DAY) throw new TRPCError({ code: "TOO_MANY_REQUESTS", message: "We received several requests from this connection today. Please email thecannerymarketplace@gmail.com." });
      const digits = input.phone.replace(/\D/g, "").replace(/^1(?=\d{10}$)/, "");
      const id = await createGiftRequest(ctx.db, {
        company: clean(input.company), contactName: clean(input.contactName), email: input.email.trim().toLowerCase(),
        phone: digits ? `(${digits.slice(0, 3)}) ${digits.slice(3, 6)}-${digits.slice(6)}` : null,
        quantity: Number(input.quantity), budgetPerGift: input.budgetPerGift, neededBy: input.neededBy || null, deliveryMethod: input.deliveryMethod,
        destinations: clean(input.destinations) || null,
        branding: JSON.stringify(input.branding.filter((item) => (BRANDING_OPTIONS as readonly string[]).includes(item))),
        cardMessage: input.branding.includes("Custom card message") ? input.cardMessage.trim() || null : null, logoLink: input.logoLink.trim() || null,
        startingBox: input.startingBox.trim() || null, customBox: input.customBox,
        preferredCategories: JSON.stringify(input.customBox ? input.preferredCategories.filter((item) => (GIFT_CATEGORIES as readonly string[]).includes(item)) : []),
        preferredMakers: input.customBox ? clean(input.preferredMakers) || null : null, message: input.message.trim(), sourceHash: hash,
      });
      await sendAutomaticEmail(ctx.env, ctx.db, "giftRequestReceived", input.email.trim().toLowerCase(), { firstName: clean(input.contactName).split(" ")[0], company: clean(input.company), quantity: Number(input.quantity) });
      return { id };
    }),
  }),
  // Owner managed content: home page highlights and the About page gallery.
  home: router({ highlights: publicProcedure.query(({ ctx }) => listPublicHighlights(ctx.db)) }),
  gallery: router({ list: publicProcedure.query(({ ctx }) => listGalleryPhotos(ctx.db)) }),
  // Owner replacements for the named image spots. Spots with no entry use the built-in default.
  siteImages: router({ list: publicProcedure.query(({ ctx }) => listSiteImages(ctx.db)) }),
  directory: router({
    // Paged: 10, 25, or 50 makers per request. "cursor" is how many have already been shown.
    page: publicProcedure.input(z.object({
      cursor: z.number().int().min(0).max(100_000).nullish(),
      limit: z.number().int().refine((value) => (DIRECTORY_PAGE_SIZES as readonly number[]).includes(value), "Choose 10, 25, or 50").default(10),
      category: z.string().trim().max(100).optional(),
      search: z.string().trim().max(80).optional(),
    })).query(({ ctx, input }) => listPublicVendorPage(ctx.db, { offset: input.cursor ?? 0, limit: input.limit, category: input.category || undefined, search: input.search || undefined })),
    categories: publicProcedure.query(({ ctx }) => listPublicVendorCategories(ctx.db)),
    // The list makers pick from (managed by the owners in the Categories tab).
    makerCategories: publicProcedure.query(({ ctx }) => listCategoryNames(ctx.db)),
    featured: publicProcedure.query(({ ctx }) => listFeaturedVendorProfiles(ctx.db, 3)),
    // Old addresses of renamed listings still find the listing (the page then shows its current address).
    bySlug: publicProcedure.input(z.object({ slug: z.string().trim().min(1).max(160) })).query(async ({ ctx, input }) => {
      const found = await getPublicVendorProfile(ctx.db, input.slug);
      if (found) return found;
      const moved = await redirectFor(ctx.db, input.slug);
      return moved ? getPublicVendorProfile(ctx.db, moved) : null;
    }),
  }),
});

// Mounted at /api/vendor/trpc, behind the vendor Cloudflare Access app.
// Image uploads use the raw POST /api/vendor/upload route instead (see media.ts).
export const vendorRouter = router({
  vendorPortal: router({
    me: vendorProcedure.query(({ ctx }) => ({ email: ctx.email })),
    // Approved reviews of this maker's listings.
    reviews: vendorProcedure.query(({ ctx }) => reviewsForMakerEmail(ctx.db, ctx.email)),
    // Every listing tied to this login email, plus new listings still waiting for approval.
    listings: vendorProcedure.query(({ ctx }) => listMakerListings(ctx.db, ctx.email, ctx.vendorAccount.id)),
    // AI writing help on listing text: improve what the maker wrote, or write it for them.
    aiWrite: vendorProcedure.input(aiWriteSchema).mutation(({ ctx, input }) => aiWrite(ctx.env, ctx.db, { email: ctx.email, role: "maker" }, input)),
    submit: vendorProcedure.input(makerSubmissionSchema).mutation(async ({ ctx, input }) => {
      // Makers can only change listings tied to their own email. A new listing gets a web address no one else uses.
      // Featured, order, and visibility stay under owner control, whatever the browser sends.
      let owner: { slug: string; featured: boolean; displayOrder: number; active: boolean };
      if (input.profileId) {
        const owned = await makerOwnsProfile(ctx.db, input.profileId, ctx.email);
        if (!owned) throw new TRPCError({ code: "FORBIDDEN", message: "This listing is not tied to your login email. Ask The Cannery Marketplace to connect it to you." });
        owner = owned;
      } else {
        owner = { slug: await freeSlugFor(ctx.db, input.name), featured: false, displayOrder: 100, active: true };
      }
      const { slug, featured, displayOrder, active } = owner;
      return { id: await createVendorSubmission(ctx.db, ctx.vendorAccount.id, { ...input, slug, featured, displayOrder, active }), status: "pending" as const };
    }),
  }),
});

// Mounted at /api/admin/trpc, behind the admin Cloudflare Access app.
export const adminRouter = router({
  adminPortal: router({
    me: adminProcedure.query(({ ctx }) => ({ email: ctx.email })),
    dashboard: adminProcedure.query(async ({ ctx }) => ({ submissions: await listVendorSubmissions(ctx.db), vendors: await listAllVendorProfiles(ctx.db), giftBoxesEnabled: await giftBoxesEnabled(ctx.db) })),
    review: adminProcedure.input(reviewDecisionSchema).mutation(async ({ ctx, input }) => {
      await reviewVendorSubmission(ctx.db, input.submissionId, input.decision, input.note, input.category);
      // An approved rename moves the page to the new name's address (the old one keeps working).
      if (input.decision === "approved") {
        const submission = (await ctx.db.select({ slug: vendorSubmissionsTable.slug }).from(vendorSubmissionsTable).where(eqOp(vendorSubmissionsTable.id, input.submissionId)).limit(1))[0];
        const profile = submission && (await ctx.db.select({ id: vendorProfilesTable.id }).from(vendorProfilesTable).where(eqOp(vendorProfilesTable.slug, submission.slug)).limit(1))[0];
        if (profile) await fixListingAddress(ctx.db, profile.id);
      }
      return { success: true };
    }),
    setGiftBoxesEnabled: adminProcedure.input(z.object({ enabled: z.boolean() })).mutation(async ({ ctx, input }) => { await setSiteSetting(ctx.db, "gift_boxes_enabled", String(input.enabled)); return { success: true }; }),
    // Free tier guardrails: today's AI use and photo storage, shown on the Overview.
    usage: adminProcedure.query(({ ctx }) => usageSummary(ctx.db)),
    // Recounts photo storage now and removes photos nothing uses (older than a week). Also runs nightly.
    runStorageCheck: adminProcedure.mutation(({ ctx }) => runStorageMaintenance(ctx.env, { removeUnused: true })),
    // The same writing help for owners (listing editor and home highlights), with a higher daily limit.
    aiWrite: adminProcedure.input(aiWriteSchema).mutation(({ ctx, input }) => aiWrite(ctx.env, ctx.db, { email: ctx.email, role: "owner" }, input)),
    // Maker application submissions. "invited" also adds the email to the maker portal guest list.
    applications: adminProcedure.query(({ ctx }) => listApplications(ctx.db)),
    setApplicationStatus: adminProcedure.input(z.object({ id: z.number().int().positive(), status: z.enum(["new", "invited", "declined", "archived"]), note: z.string().trim().max(1200).default("") })).mutation(async ({ ctx, input }) => {
      const application = await getApplication(ctx.db, input.id);
      if (!application) throw new TRPCError({ code: "NOT_FOUND", message: "That application no longer exists. Refresh the page." });
      // Inviting gives the applicant maker portal access and starts their listing for them.
      let listingStarted = false;
      if (input.status === "invited") {
        await addMakerInvites(ctx.db, [application.email], ctx.email);
        listingStarted = (await startListingFromApplication(ctx.db, application)).created;
      }
      await setApplicationStatus(ctx.db, input.id, input.status, input.note);
      return { success: true, email: application.email, listingStarted };
    }),
    // Listings the owners start for a maker to finish (drafts, never public until approved).
    startedListings: adminProcedure.query(({ ctx }) => listStartedListings(ctx.db)),
    startListing: adminProcedure.input(startListingSchema).mutation(({ ctx, input }) => startListingForMaker(ctx.db, input, ctx.email)),
    startListings: adminProcedure.input(z.object({ listings: z.array(startListingSchema).min(1).max(500) })).mutation(async ({ ctx, input }) => {
      const started = [];
      for (const listing of input.listings) started.push({ name: listing.name, email: listing.email, ...(await startListingForMaker(ctx.db, listing, ctx.email)) });
      return { started };
    }),
    deleteStartedListing: adminProcedure.input(z.object({ id: z.number().int().positive() })).mutation(async ({ ctx, input }) => { await deleteStartedListing(ctx.db, input.id); return { success: true }; }),
    deleteApplication: adminProcedure.input(z.object({ id: z.number().int().positive() })).mutation(async ({ ctx, input }) => { await deleteApplication(ctx.db, input.id); return { success: true }; }),
    // Owner support: edit any listing directly. Setting a login email also invites that maker to the portal.
    updateVendor: adminProcedure.input(ownerVendorSchema.extend({ id: z.number().int().positive() })).mutation(async ({ ctx, input }) => {
      const { id, ...values } = input;
      // Only 3 makers can be featured at a time.
      if (values.featured) {
        const before = (await ctx.db.select({ featured: vendorProfilesTable.featured }).from(vendorProfilesTable).where(eqOp(vendorProfilesTable.id, id)).limit(1))[0];
        if (!before?.featured) await assertFeaturedRoom(ctx.db, [id]);
      }
      const result = await updateVendorProfileAsOwner(ctx.db, id, values, ctx.email);
      await syncFeaturedHistory(ctx.db, ctx.email);
      // A new business name gets a matching page address; the old address keeps working.
      const moved = await fixListingAddress(ctx.db, id);
      return { ...result, slug: moved?.to ?? result.slug, movedFrom: moved?.from ?? null };
    }),
    // Same change to many listings at once: login email ("" clears it), visibility, or featured.
    bulkUpdateVendors: adminProcedure.input(z.object({
      ids: z.array(z.number().int().positive()).min(1, "Select at least one listing").max(500),
      loginEmail: z.union([z.literal(""), z.string().trim().toLowerCase().email().max(320)]).optional(),
      active: z.boolean().optional(),
      featured: z.boolean().optional(),
    })).mutation(async ({ ctx, input }) => {
      const { ids, ...change } = input;
      if (change.featured) await assertFeaturedRoom(ctx.db, ids);
      const result = await bulkUpdateVendorProfiles(ctx.db, ids, change, ctx.email);
      if (change.featured !== undefined) await syncFeaturedHistory(ctx.db, ctx.email);
      return result;
    }),
    // Permanent delete of one or many listings (the dashboard asks for confirmation first).
    deleteVendors: adminProcedure.input(z.object({ ids: z.array(z.number().int().positive()).min(1, "Select at least one listing").max(500) })).mutation(async ({ ctx, input }) => { const result = await deleteVendorProfiles(ctx.db, input.ids); await syncFeaturedHistory(ctx.db, ctx.email); return result; }),
    setVendorActive: adminProcedure.input(z.object({ id: z.number().int().positive(), active: z.boolean() })).mutation(async ({ ctx, input }) => { await setVendorActive(ctx.db, input.id, input.active); return { success: true }; }),
    // Uploads use POST /api/admin/upload?slot=... (raw bytes, see media.ts). These edit or undo them.
    // Image spots use Draft then Publish, like site text. Uploads arrive as drafts (see media.ts).
    siteImageDrafts: adminProcedure.query(({ ctx }) => listImageDrafts(ctx.db)),
    siteImagesPreview: adminProcedure.query(({ ctx }) => previewSiteImages(ctx.db)),
    setSiteImageAlt: adminProcedure.input(z.object({ id: z.enum(SITE_IMAGE_SLOT_IDS), alt: z.string().trim().max(300) })).mutation(async ({ ctx, input }) => { await saveImageDraftAlt(ctx.db, input.id, input.alt, ctx.email); return { success: true }; }),
    resetSiteImage: adminProcedure.input(z.object({ id: z.enum(SITE_IMAGE_SLOT_IDS) })).mutation(async ({ ctx, input }) => { await draftOriginalImage(ctx.env, ctx.db, input.id, ctx.email); return { success: true }; }),
    discardSiteImageDraft: adminProcedure.input(z.object({ id: z.enum(SITE_IMAGE_SLOT_IDS) })).mutation(async ({ ctx, input }) => { await discardImageDraft(ctx.env, ctx.db, input.id); return { success: true }; }),
    publishSiteImages: adminProcedure.input(z.object({ ids: z.array(z.enum(SITE_IMAGE_SLOT_IDS)).max(20) })).mutation(({ ctx, input }) => publishSiteImages(ctx.env, ctx.db, input.ids)),
    // One button for every page: publishes all text and image drafts together.
    publishAllPageDrafts: adminProcedure.mutation(async ({ ctx }) => {
      const text = await publishSiteText(ctx.db, "all", ctx.email);
      const images = await publishSiteImages(ctx.env, ctx.db, "all");
      return { text: text.published, images: images.published };
    }),
    // Maker portal guest list. Owners paste emails here; no Cloudflare dashboard needed.
    makerInvites: adminProcedure.query(({ ctx }) => listMakerInvites(ctx.db)),
    addMakerInvites: adminProcedure.input(z.object({ emails: z.array(z.string().trim().toLowerCase().email().max(320)).min(1).max(200) })).mutation(async ({ ctx, input }) => ({ added: await addMakerInvites(ctx.db, input.emails, ctx.email) })),
    // The mapping between a listing and the maker email that may edit it. "" disconnects.
    assignListing: adminProcedure.input(z.object({ profileId: z.number().int().positive(), email: z.union([z.literal(""), z.string().trim().toLowerCase().email().max(320)]) })).mutation(({ ctx, input }) => assignListingLogin(ctx.db, input.profileId, input.email, ctx.email)),
    removeMakerInvite: adminProcedure.input(z.object({ email: z.string().trim().toLowerCase().email().max(320) })).mutation(async ({ ctx, input }) => { await removeMakerInvite(ctx.db, input.email); return { success: true }; }),
    // Home page highlights. Images upload first via POST /api/admin/upload?purpose=highlight.
    highlights: adminProcedure.query(({ ctx }) => listHighlights(ctx.db)),
    saveHighlight: adminProcedure.input(highlightInput).mutation(async ({ ctx, input }) => {
      const { id, ...values } = input;
      if (!id) return { id: await createHighlight(ctx.db, values) };
      const current = await getHighlight(ctx.db, id);
      if (!current) throw new TRPCError({ code: "NOT_FOUND", message: "Highlight not found." });
      await updateHighlight(ctx.db, id, values);
      if (current.imageUrl !== (values.imageUrl || null)) await deleteSiteImageObject(ctx.env, current.imageUrl);
      return { id };
    }),
    deleteHighlight: adminProcedure.input(z.object({ id: z.number().int().positive() })).mutation(async ({ ctx, input }) => {
      const current = await getHighlight(ctx.db, input.id);
      await deleteHighlight(ctx.db, input.id);
      await deleteSiteImageObject(ctx.env, current?.imageUrl);
      return { success: true };
    }),
    // About page gallery. Photos are added via POST /api/admin/upload?purpose=gallery.
    updateGalleryPhoto: adminProcedure.input(z.object({ id: z.number().int().positive(), alt: z.string().trim().min(3).max(300), caption: z.string().trim().max(200) })).mutation(async ({ ctx, input }) => { await updateGalleryPhoto(ctx.db, input.id, input); return { success: true }; }),
    deleteGalleryPhoto: adminProcedure.input(z.object({ id: z.number().int().positive() })).mutation(async ({ ctx, input }) => {
      const current = await getGalleryPhoto(ctx.db, input.id);
      await deleteGalleryPhoto(ctx.db, input.id);
      await deleteSiteImageObject(ctx.env, current?.url);
      return { success: true };
    }),
    reorderGallery: adminProcedure.input(z.object({ ids: z.array(z.number().int().positive()).max(50) })).mutation(async ({ ctx, input }) => { await reorderGalleryPhotos(ctx.db, input.ids); return { success: true }; }),
    // Site text editor: drafts, preview, publish, history, restore original.
    siteText: adminProcedure.query(({ ctx }) => listSiteTextForOwners(ctx.db)),
    siteTextPreview: adminProcedure.query(({ ctx }) => previewSiteText(ctx.db)),
    saveSiteTextDraft: adminProcedure.input(z.object({ key: z.string().max(80), text: z.string().max(2400) })).mutation(({ ctx, input }) => saveSiteTextDraft(ctx.db, input.key, input.text, ctx.email)),
    discardSiteTextDraft: adminProcedure.input(z.object({ key: z.string().max(80) })).mutation(async ({ ctx, input }) => { await discardSiteTextDraft(ctx.db, input.key); return { success: true }; }),
    restoreOriginalSiteText: adminProcedure.input(z.object({ key: z.string().max(80) })).mutation(({ ctx, input }) => restoreOriginalSiteText(ctx.db, input.key, ctx.email)),
    publishSiteText: adminProcedure.input(z.object({ keys: z.union([z.literal("all"), z.array(z.string().max(80)).max(400)]) })).mutation(({ ctx, input }) => publishSiteText(ctx.db, input.keys, ctx.email)),
    // Gift boxes, checkout settings, and corporate requests (all hidden until gift boxes are on).
    giftBoxes: adminProcedure.query(async ({ ctx }) => {
      const settings = await getCommerceSettings(ctx.db);
      return { boxes: await listGiftBoxes(ctx.db), settings, squareApiReady: squareApiReady(ctx.env, settings), hasSquareToken: Boolean(ctx.env.SQUARE_ACCESS_TOKEN) };
    }),
    saveGiftBox: adminProcedure.input(giftBoxSchema).mutation(async ({ ctx, input }) => {
      const saved = await saveGiftBox(ctx.db, input);
      if (!saved) throw new TRPCError({ code: "NOT_FOUND", message: "That gift box no longer exists. Refresh the page." });
      if (saved.previousImage && saved.previousImage !== (input.imageUrl || null)) await deleteSiteImageObject(ctx.env, saved.previousImage);
      return { id: saved.id };
    }),
    deleteGiftBox: adminProcedure.input(z.object({ id: z.number().int().positive() })).mutation(async ({ ctx, input }) => {
      const removed = await deleteGiftBox(ctx.db, input.id);
      await deleteSiteImageObject(ctx.env, removed?.imageUrl);
      return { success: true };
    }),
    saveCommerceSettings: adminProcedure.input(commerceSettingsSchema).mutation(async ({ ctx, input }) => { await setCommerceSettings(ctx.db, input); return { success: true }; }),
    giftRequests: adminProcedure.query(({ ctx }) => listGiftRequests(ctx.db)),
    updateGiftRequest: adminProcedure.input(z.object({ id: z.number().int().positive(), status: z.enum(GIFT_REQUEST_STATUSES), adminNote: z.string().trim().max(1200).default(""), quoteAmount: z.string().trim().max(40).default(""), externalOrderId: z.string().trim().max(64).default("") })).mutation(async ({ ctx, input }) => { const { id, ...change } = input; await updateGiftRequest(ctx.db, id, change); return { success: true }; }),
    deleteGiftRequest: adminProcedure.input(z.object({ id: z.number().int().positive() })).mutation(async ({ ctx, input }) => { await deleteGiftRequest(ctx.db, input.id); return { success: true }; }),
    // Emails the site sends for the owners (Preview, then Send). See worker/email.ts.
    emailSetup: adminProcedure.query(async ({ ctx }) => ({ ready: emailReady(ctx.env), from: ctx.env.EMAIL_FROM ?? "", replyTo: ctx.env.EMAIL_REPLY_TO ?? "", sentToday: await sentToday(ctx.db), dailyLimit: EMAIL_DAILY_LIMIT, autoSend: await getAutoSend(ctx.db) })),
    setEmailAutoSend: adminProcedure.input(z.object({ id: z.enum(AUTO_SEND_TEMPLATES), on: z.boolean() })).mutation(async ({ ctx, input }) => { await setAutoSend(ctx.db, input.id, input.on); return { success: true }; }),
    emailTemplates: adminProcedure.query(({ ctx }) => listEmailTemplates(ctx.db)),
    saveEmailTemplate: adminProcedure.input(emailTemplateInput).mutation(async ({ ctx, input }) => { await saveEmailTemplate(ctx.db, input.id, input.subject, input.body, ctx.email); return { success: true }; }),
    resetEmailTemplate: adminProcedure.input(z.object({ id: z.enum(EMAIL_TEMPLATE_IDS) })).mutation(async ({ ctx, input }) => { await resetEmailTemplate(ctx.db, input.id); return { success: true }; }),
    sendEmail: adminProcedure.input(sendEmailInput).mutation(({ ctx, input }) => sendEmail(ctx.env, ctx.db, { ...input, sentBy: ctx.email })),
    emailLog: adminProcedure.query(({ ctx }) => listEmailLog(ctx.db)),
    // Maker categories: add, rename (updates every listing), reorder, delete (moves listings).
    categories: adminProcedure.query(({ ctx }) => listCategoriesForOwners(ctx.db)),
    addCategory: adminProcedure.input(z.object({ name: z.string().max(60) })).mutation(({ ctx, input }) => addCategory(ctx.db, input.name)),
    adoptCategory: adminProcedure.input(z.object({ name: z.string().max(60) })).mutation(({ ctx, input }) => adoptCategory(ctx.db, input.name)),
    renameCategory: adminProcedure.input(z.object({ id: z.number().int().positive(), name: z.string().max(60) })).mutation(({ ctx, input }) => renameCategory(ctx.db, input.id, input.name)),
    deleteCategory: adminProcedure.input(z.object({ id: z.number().int().positive(), moveTo: z.string().max(60).default("") })).mutation(({ ctx, input }) => deleteCategory(ctx.db, input.id, input.moveTo)),
    reorderCategories: adminProcedure.input(z.object({ ids: z.array(z.number().int().positive()).max(200) })).mutation(async ({ ctx, input }) => { await reorderCategories(ctx.db, input.ids); return { success: true }; }),
    // Maker page check: is each page public, and does its address match the business name?
    checkListings: adminProcedure.query(async ({ ctx }) => {
      const rows = await ctx.db.select({ id: vendorProfilesTable.id, name: vendorProfilesTable.name, slug: vendorProfilesTable.slug, active: vendorProfilesTable.active }).from(vendorProfilesTable);
      return rows.map((row) => ({ ...row, addressOk: addressMatchesName(row.name, row.slug), suggested: suggestedAddress(row.name) }));
    }),
    fixListingAddress: adminProcedure.input(z.object({ id: z.number().int().positive() })).mutation(async ({ ctx, input }) => ({ fixed: await fixListingAddress(ctx.db, input.id) })),
    fixAllListingAddresses: adminProcedure.mutation(async ({ ctx }) => ({ fixed: await fixAllListingAddresses(ctx.db) })),
    setGiftCardsEnabled: adminProcedure.input(z.object({ enabled: z.boolean() })).mutation(async ({ ctx, input }) => { await setSiteSetting(ctx.db, "gift_cards_enabled", String(input.enabled)); return { success: true }; }),
    saveGiftCardUrl: adminProcedure.input(giftCardUrlSchema).mutation(async ({ ctx, input }) => { await setSiteSetting(ctx.db, "gift_card_url", input.url); return { success: true }; }),
    saveMarketplaceSocials: adminProcedure.input(marketplaceSocialSchema).mutation(async ({ ctx, input }) => { await setSiteSetting(ctx.db, "marketplace_socials", JSON.stringify(input)); return { success: true }; }),
    saveStoreHours: adminProcedure.input(storeHoursSchema).mutation(async ({ ctx, input }) => {
      const ids = new Set(input.specials.map((item) => item.id));
      if (ids.size !== input.specials.length) throw new TRPCError({ code: "BAD_REQUEST", message: "Two holiday entries have the same id. Reload the page and try again." });
      await setSiteSetting(ctx.db, "store_hours", JSON.stringify({ ...input, specials: [...input.specials].sort((a, b) => a.start.localeCompare(b.start)) }));
      return { success: true };
    }),
    // Reviews: approve or remove (spam, profanity, off topic), feature up to 6 on the home page, add real reviews from elsewhere.
    reviews: adminProcedure.query(async ({ ctx }) => ({ reviews: await listReviewsForOwners(ctx.db), googleUrl: await getSiteSetting(ctx.db, "google_review_url", "") })),
    pendingReviews: adminProcedure.query(({ ctx }) => pendingReviewCount(ctx.db)),
    setReviewStatus: adminProcedure.input(z.object({ id: z.number().int().positive(), status: z.enum(["pending", "approved", "rejected"]), note: z.string().trim().max(500).default("") })).mutation(async ({ ctx, input }) => { await setReviewStatus(ctx.db, input.id, input.status, input.note, ctx.email); return { success: true }; }),
    setReviewFeatured: adminProcedure.input(z.object({ id: z.number().int().positive(), featured: z.boolean() })).mutation(async ({ ctx, input }) => { await setReviewFeatured(ctx.db, input.id, input.featured); return { success: true }; }),
    addReview: adminProcedure.input(ownerReviewSchema).mutation(async ({ ctx, input }) => { const { confirmed: _confirmed, ...values } = input; return { id: await addOwnerReview(ctx.db, values, ctx.email) }; }),
    editReview: adminProcedure.input(reviewEditSchema).mutation(async ({ ctx, input }) => { const result = await editReview(ctx.db, input, ctx.email); await deleteReviewPhoto(ctx.env, result.removedPhoto); return { success: true }; }),
    deleteReview: adminProcedure.input(z.object({ id: z.number().int().positive() })).mutation(async ({ ctx, input }) => { await deleteReviewPhoto(ctx.env, await deleteReview(ctx.db, input.id)); return { success: true }; }),
    setGoogleReviewUrl: adminProcedure.input(z.object({ url: z.union([z.literal(""), z.string().trim().url("Paste the full link, starting with https://").max(400).refine((value) => /^https:\/\/([a-z0-9-]+\.)*(google\.com|g\.page|goo\.gl)\//i.test(value), "Use the review link from your Google Business Profile.")]) })).mutation(async ({ ctx, input }) => { await setSiteSetting(ctx.db, "google_review_url", input.url); return { success: true }; }),
    bulkImport: adminProcedure.input(z.object({ vendors: z.array(ownerVendorSchema).min(1).max(500) })).mutation(async ({ ctx, input }) => {
      const result = await bulkImportVendorProfiles(ctx.db, input.vendors, ctx.email);
      // Spreadsheets can mark more than 3 as featured; the earliest featured ones stay.
      await syncFeaturedHistory(ctx.db, ctx.email); await trimFeatured(ctx.db); await syncFeaturedHistory(ctx.db, ctx.email);
      return result;
    }),
    // Featured makers (home page and Makers spotlight): up to 3, with a history of turns.
    featuredMakers: adminProcedure.query(({ ctx }) => featuredOverview(ctx.db)),
    setFeatured: adminProcedure.input(z.object({ id: z.number().int().positive(), on: z.boolean(), replaceId: z.number().int().positive().optional() })).mutation(async ({ ctx, input }) => { await setFeatured(ctx.db, input.id, input.on, ctx.email, input.replaceId); return { success: true }; }),
  }),
});

// Type only: lets the React client call all three endpoints through one typed client.
// Each sub router is still served from its own URL, so the public endpoint has no admin procedures.
export const appRouter = mergeRouters(publicRouter, vendorRouter, adminRouter);
export type AppRouter = typeof appRouter;
