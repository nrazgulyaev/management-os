# Stay taxes and guest registration: questions for an Indonesian lawyer and tax adviser

The product has a calculation and a guest register that are **switched off** for every company.
Nothing is filled in: no tax, no rate, no required guest field. These answers decide what a
company should type in, and what we still have to build.

What is quoted below was read on 2026-12-23 on pasal.id, a third-party copy of the
legislation. It marks some texts as not yet checked against the official file, so the
adviser should confirm each against the official text and any later change. Nothing here is
legal advice.

## Sources we opened

| Text | What it says (our summary) | Link |
| --- | --- | --- |
| UU 1/2022, art. 50 and 53 | A regional tax (PBJT) covers hotel services; the list includes villas, pondok wisata, guesthouses and private homes run as hotels | https://pasal.id/peraturan/uu/uu-no-1-tahun-2022#pasal-53 |
| UU 1/2022, art. 56 | The tax subject is the consumer; the taxpayer is the person or company that sells or delivers the service | https://pasal.id/peraturan/uu/uu-no-1-tahun-2022#pasal-56 |
| UU 1/2022, art. 57 and 58 | The base is the amount the consumer paid; the general maximum rate is 10%; rates are set by regional regulation (Perda) | https://pasal.id/peraturan/uu/uu-no-1-tahun-2022#pasal-58 |
| UU 6/2011, art. 72 and 117 | The owner or manager of accommodation must give data on foreigners staying there when an immigration officer asks; failing to is punishable | https://pasal.id/peraturan/uu/uu-no-6-tahun-2011#pasal-72 |
| UU 27/2022, art. 20 | Processing personal data needs a legal basis (consent, contract, legal duty and others) | https://pasal.id/peraturan/uu/uu-no-27-tahun-2022#pasal-20 |
| UU 27/2022, art. 43 to 46 | Duties to delete or destroy data and to tell the person; a breach must be notified within 3 x 24 hours | https://pasal.id/peraturan/uu/uu-no-27-tahun-2022#pasal-46 |
| UU 27/2022, art. 56 | Conditions for sending personal data outside Indonesia | https://pasal.id/peraturan/uu/uu-no-27-tahun-2022#pasal-56 |

## Accommodation tax

1. Which regency or city regulation applies to each villa, and what rate and start date does it set for villas?
   *Why:* the company types the rate and dates per villa. *Depends:* the "Add a tax" form.
2. Who is the taxpayer when a management company takes bookings for a villa it does not own: the owner, the manager, or whoever receives the money? Who must be registered (NPWPD) and file?
   *Why:* decides whose report this is. *Depends:* whether the report stays per company or must be split per owner, and whether owner statements must ever show the tax.
3. What exactly is the base: the nightly price, cleaning and service fees, extra services, deposits, cancellation fees, damage charges? Is it the price before or after a platform's commission and discounts?
   *Why:* art. 57 says "the amount paid by the consumer". *Depends:* the two bases we offer (price of the stay, with or without the cleaning fee); added booking charges are not included today.
4. When a price already contains the tax, how is it taken out, and how are amounts rounded (per bill, per month, to which unit)?
   *Why:* we divide by (100 + rate) and round each booking to 0.01. *Depends:* the rounding rule shown on screen.
5. Which date puts a stay into a period and which rate applies when the rate changes during a stay: booking, payment, check-in, check-out, or night by night?
   *Why:* today the company picks check-in or check-out for the month, and the rate is taken by check-in date. *Depends:* whether we must split a stay by night.
6. When a booking platform (Airbnb, Booking.com, Agoda and others) receives the money, does it collect or remit any of this tax? If so, how is double payment avoided and what proof is kept?
   *Why:* the report currently counts every confirmed stay. *Depends:* excluding or marking platform bookings.
7. Are stays of the owner, free stays, long stays or monthly leases taxed or exempt?
   *Why:* stays with no price are left out and listed. *Depends:* an exemption setting.
8. Are there other charges per night or per guest in our areas (service charge, village or banjar contributions)? Which are taxes and which are agreed fees?
   *Why:* we allow percent and fixed amounts per night, person, or person-night. *Depends:* whether that is enough.
9. How do VAT (PPN), income tax and the accommodation tax relate for these services, for the manager and for the owner?
   *Why:* this tool must not be read as covering them. *Depends:* the wording on the screen.
10. What must a guest receive: a bill or invoice showing the tax separately? Which numbering and language?
    *Why:* guest prices and receipts are unchanged today. *Depends:* the price page and receipts.
11. What must be kept, for how long, and in what form is it filed (deadline, portal, attachments)?
    *Why:* we only export CSV. *Depends:* the export layout.

## Levy on foreign tourists (Bali)

12. Does the Bali levy on foreign tourists (Perda 6/2023 as amended by Perda 2/2025, and the governor's regulations on payment) give accommodation providers any duty to check, collect or report? We saw these texts listed but did not read them: https://pasal.id/peraturan/perda/perda-prov-bali-no-2-tahun-2025
    *Why:* a duty would need a field on the guest record. *Depends:* check-in questions and the export.

## Reporting foreign guests

13. Beyond answering an officer's request (UU 6/2011 art. 72), must foreign guests be reported on arrival (for example through an immigration or police system)? By whom, within what time, with which fields?
    *Why:* nothing is sent from the product. *Depends:* required fields, a deadline reminder, the export format.
14. Are Indonesian guests subject to any registration or reporting duty (local police, banjar)?
    *Why:* same. *Depends:* whether KTP details must be collected.
15. Which details must be recorded for each guest, including children? Is a copy of the document required, or are the details enough?
    *Why:* each company ticks its required fields; none are ticked by default. *Depends:* the completeness warning.

## Personal data

16. What is our legal basis for keeping names, nationality, document numbers and birth dates, and what must the guest be told or agree to? Are we the controller or a processor for the villa company?
    *Why:* art. 20. *Depends:* a notice or consent at check-in, contract terms with companies.
17. How long must and may registration data be kept? Do the reporting or tax duties require longer than our default of 30 days after check-out?
    *Why:* the same period as for guest ID files applies: the number and birth date are then removed; name, nationality and document type stay with the booking. *Depends:* the retention setting and what exactly is erased.
18. Children's data is listed as specific data (art. 4). What extra conditions apply?
    *Why:* children can be recorded. *Depends:* consent from a parent, fields for children.
19. Our database may be hosted outside Indonesia. What do art. 56 and later rules require?
    *Why:* hosting and processors. *Depends:* contracts, hosting region, consent.
20. Who must be informed when a guest's data is deleted (art. 45), and how?
    *Why:* deletion is automatic and only audited. *Depends:* a notice to the guest.
