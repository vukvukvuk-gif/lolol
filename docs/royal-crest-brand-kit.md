# Royal Crest homepage brand kit

The existing logo and heron emblem remain authoritative. No replacement logo has been created.

- crest-light.svg: existing emblem geometry recolored for navy backgrounds.
- standard-seal.svg: house-brand seal, not a third-party credential or certification.
- wing-lines.svg: coastal/wing-inspired decorative linework for dark sections.
- wing-divider.svg: small accent used with section labels.
- trust-icons.svg: four coordinated two-tone SVG symbols for existing trust claims.

Palette: royal navy #102b49, deep navy #0b2136, teal #226b70, coastal teal #83b6b8, ivory #f8f8f3. Inter for web copy and headings; original wordmark stays unchanged.

Review content is transcribed from owner-supplied screenshots; excerpts are marked. The owner supplied the rating of 4.9/5 and 30 reviews as of 2026-11-30. The Google Maps link is a search link, not a verified direct profile or review URL. Update the googleRating object and visible rating date when the count changes; replace its URL with the confirmed listing link when available. No automated Google review scraping, fabricated reviews, or third-party certification claims are introduced.

## Teal-first refinement

The homepage uses teal as the primary surface and navy for typography and secondary accents. Section-flow.svg is a full-width wave transition; wing-texture.svg and wing-texture-teal.svg create coordinated light and dark motifs. The header uses logo-refined.svg, the footer uses crest-refined.svg. These are smoothed derivatives of the existing raster-traced vector, not master artwork. The unmodified original files remain available. For final brand fidelity, replace the traced assets with the original high-resolution transparent PNG or clean designer vector. Reviews cycle every 14 seconds only while visible, with pause, keyboard, swipe and reduced-motion support. No third-party carousel dependency.

## Landing and confirmation consistency

The campaign landing page retains its original centered promotional hero, underlined booking fields, static eight-review grid, contact section, FAQ, and footer organization. Its presentation uses the teal-first palette, refined emblem, Inter typography, coastal wing textures and a subtle wave transition. The exact form markup, Meta Pixel and submission script remain intact. The homepage retains its separate rotating review carousel. The thank-you page retains its existing playback script, original video, compact viewport-aware sizing, and no banner; its pale teal background and teal CTA match the homepage.

## Homepage motion

Coastal Flow v3 animates only the existing decorative texture layers in the hero, About, Reviews, FAQ, final quote section and footer. The original wing geometry is retained in two thicker-stroke derivatives used only by motion-enabled browsers. Desktop movement is bounded at 120px horizontally / 135px vertically; mobile at 65px / 72px. Vertical parallax is relative to each section's position in the viewport; horizontal phase is shared across the page. Motion is eased over 110ms and ceases when scrolling settles. White sections, photos, all layout and foreground markup, gradients and dividers remain unchanged. Reduced-motion users retain the original static motifs. Landing and thank-you pages are untouched.

Coastal Flow v4: the background image is anchored to the outside edge of the existing 160px overscan layer, not the original section boundary. At maximum negative desktop translation the SVG still extends 40px beyond the right edge and 25px below the bottom edge. Background image sizes are expanded by 160px to compensate for the shifted anchor. This prevents the clipped SVG edges from appearing to float inside the section. No foreground changes.

Coastal Flow v5: the landing page opts in to the shared animation controller and stylesheet. Existing hero, FAQ and footer pseudo-element textures receive the same motion limits, easing, overscan and reduced-motion behavior as the homepage. The homepage visual behavior is unchanged; landing white sections, centered form, static reviews, offer, Meta Pixel and submission script are preserved exactly. The thank-you page does not load the motion assets.

Coastal Flow v6: per owner request, the homepage final quote banner and landing footer are solid deep teal (#226b70) and pale coastal teal (#e0eeeb), respectively. Both are excluded from the shared animation selector and their decorative pseudo-elements are removed even with JavaScript disabled. The homepage footer and FAQ motifs remain unchanged because they were not marked for removal. The thank-you page remains unchanged.

Coastal Flow v7: the animated About and FAQ surfaces use a restrained pale teal gradient (#f0f7f4 to #dcebe7); Reviews uses deep teal (#1c6065 to #28777b); the homepage footer uses coastal teal (#e7f1ee to #d2e5e1). Both heroes retain their photographs and existing opacity-based deep-to-brand-teal overlays. The gradient is static beneath the moving motif and remains available with reduced motion enabled. The solid homepage quote banner and landing footer, white sections, animation controller, thank-you page, and business functionality are unchanged.

Gradient refinement: the landing hero now uses a more distinct deep-to-coastal-teal translucent overlay (#164c51f2 to #347c80ce), preserving the photograph and centered form. The landing FAQ and full thank-you page background share a static pale teal gradient (#f1f8f5 to #d1e7e2). The landing footer and homepage closing CTA retain their previously requested solid backgrounds. The thank-you card, existing static motif, video playback and responsive dimensions remain unchanged; no motion code is loaded there.

Gradient contrast refinement: the landing hero now uses a clearly distinct horizontal deep teal to coastal teal overlay (#123e43f5 to #367f82ed) over the same photograph. The thank-you page uses those same two teal hues at full opacity (#123e43 to #367f82), with the existing static light-colored wing motif. No animation or video changes. Landing form, FAQ, white sections, and solid footer are unchanged.

Homepage footer refinement: remove the decorative wing layer and exclude the footer from scroll-driven motion. Keep the existing pale coastal teal gradient and all footer content. All other animated regions and the landing and thank-you pages are unchanged.
