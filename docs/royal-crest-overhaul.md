# Royal Crest main website overhaul

- Main homepage and service area pages use the new RoyalLayout and isolated royal-crest stylesheet.
- The original landing page, its JS, CSS, assets and thank-you page are unchanged.
- Quote requests from the new main form carry propertyType, service, optional company and notes; CRM ingestion supports formName and notes. Preview-only submissions are simulated server-side and do not contact production lead destinations.
- Brand colors and web vector logo are derived from the supplied Royal Crest artwork.
- Optional brand film: upload the supplied MP4 to public/royal-crest/brand-film.mp4. The About section reveals a user-initiated video control when that asset exists; no autoplay on arrival.
- Current domain, phone and support email remain unchanged pending confirmation of a new domain or email.
- Verify mobile and desktop layout, quote switch/keyboard access, preview submit, and production credentials before release. Vercel preview is noindex.
