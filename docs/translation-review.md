# Translation review — the owner's list

Strings the platform drafted in a language other than English and that a translator has not yet reviewed (owner, 18 Dec 2026; R1-D-490 (b)). They ship, marked draft in the catalogue: `DRAFT_TRANSLATIONS` and `isDraftTranslation` in `@infrabyx/ui/i18n` (`packages/ui/src/i18n/messages.ts`). To clear one, correct the string if needed and remove its key from `DRAFT_TRANSLATIONS` in the same PR; that PR records the review in `docs/decisions/pending/`.

Placeholders in braces (`{count}`, `{label}`) are filled in at run time and must stay as they are.

## Hindi (`hi-IN`), drafted in R2b, R2c, R3 and R4 (`@infrabyx/ui` 1.9.0 to 1.11.0, and 1.14.0)

| Drafted in | Key                          | English                                                              | Hindi (draft)                                                          |
| ---------- | ---------------------------- | -------------------------------------------------------------------- | ---------------------------------------------------------------------- |
| R2b        | `ui.button.busy`             | in progress                                                          | प्रगति में                                                             |
| R2b        | `ui.field.read_only`         | Read-only                                                            | केवल देखने के लिए                                                      |
| R2b        | `ui.amount.currency`         | in rupees                                                            | रुपये में                                                              |
| R2b        | `ui.amount.invalid`          | Enter an amount in rupees using digits, like 5,00,000 or 5,00,000.50 | रुपये में राशि अंकों में लिखें, जैसे 5,00,000 या 5,00,000.50           |
| R2b        | `ui.amount.precision`        | Enter paise as two digits at most, like 5,00,000.50                  | पैसे अधिकतम दो अंकों में लिखें, जैसे 5,00,000.50                       |
| R2b        | `ui.amount.too_large`        | Enter a smaller amount                                               | कम राशि लिखें                                                          |
| R2b        | `ui.amount.below_min`        | Enter {min} or more                                                  | {min} या उससे अधिक लिखें                                               |
| R2b        | `ui.amount.above_max`        | Enter {max} or less                                                  | {max} या उससे कम लिखें                                                 |
| R2b        | `ui.date.format`             | DD-MM-YYYY, IST                                                      | DD-MM-YYYY, IST                                                        |
| R2b        | `ui.date.open_calendar`      | Choose date: {label}                                                 | तारीख चुनें: {label}                                                   |
| R2b        | `ui.date.previous_month`     | Previous month                                                       | पिछला महीना                                                            |
| R2b        | `ui.date.next_month`         | Next month                                                           | अगला महीना                                                             |
| R2b        | `ui.date.legend`             | Struck dates are non-business days. Business date {date}.            | कटी हुई तारीखें कार्य-दिवस नहीं हैं। कारोबारी तारीख {date}।            |
| R2b        | `ui.date.business_date`      | business date                                                        | कारोबारी तारीख                                                         |
| R2b        | `ui.date.not_business_day`   | {date} is not a business day. Choose another date                    | {date} कार्य-दिवस नहीं है। कोई और तारीख चुनें                          |
| R2b        | `ui.date.before_min`         | Choose {min} or later                                                | {min} या उसके बाद की तारीख चुनें                                       |
| R2b        | `ui.date.after_max`          | Choose {max} or earlier                                              | {max} या उससे पहले की तारीख चुनें                                      |
| R2b        | `ui.info.button`             | About {label}                                                        | {label} के बारे में                                                    |
| R2b        | `ui.info.how_calculated`     | How this is calculated                                               | इसकी गणना कैसे होती है                                                 |
| R2c        | `ui.table.select_column`     | Select                                                               | चुनें                                                                  |
| R2c        | `ui.table.select_row`        | Select {row}                                                         | {row} चुनें                                                            |
| R2c        | `ui.table.select_all`        | Select all rows                                                      | सभी पंक्तियाँ चुनें                                                    |
| R2c        | `ui.table.actions`           | Actions                                                              | कार्रवाइयाँ                                                            |
| R2c        | `ui.table.sort_by`           | Sort by {column}                                                     | {column} के अनुसार क्रम दें                                            |
| R2c        | `ui.table.bulk_label`        | Actions on selected rows                                             | चुनी गई पंक्तियों पर कार्रवाई                                          |
| R2c        | `ui.table.selected`          | {count} selected                                                     | {count} चुनी गईं                                                       |
| R2c        | `ui.table.none_selected`     | Select rows to act on them.                                          | कार्रवाई के लिए पंक्तियाँ चुनें।                                       |
| R2c        | `ui.table.select_first`      | Select at least one row first.                                       | पहले कम से कम एक पंक्ति चुनें।                                         |
| R2c        | `ui.table.clear_selection`   | Clear selection                                                      | चयन हटाएँ                                                              |
| R2c        | `ui.table.row_count`         | {count} rows                                                         | {count} पंक्तियाँ                                                      |
| R2c        | `ui.tabbar.label`            | Main                                                                 | मुख्य                                                                  |
| R2c        | `ui.sidebar.menu`            | Menu                                                                 | मेनू                                                                   |
| R3         | `ui.dialog.cancel`           | Cancel                                                               | रद्द करें                                                              |
| R3         | `ui.toast.region`            | Notifications                                                        | सूचनाएँ                                                                |
| R3         | `ui.toast.dismiss`           | Dismiss                                                              | हटाएँ                                                                  |
| R3         | `ui.autosave.saved`          | Saved {time}                                                         | {time} पर सहेजा गया                                                    |
| R3         | `ui.autosave.saved_plain`    | Saved                                                                | सहेजा गया                                                              |
| R3         | `ui.autosave.saving`         | Saving                                                               | सहेजा जा रहा है                                                        |
| R3         | `ui.autosave.failed`         | Not saved.                                                           | सहेजा नहीं गया।                                                        |
| R3         | `ui.stepper.done`            | completed                                                            | पूरा                                                                   |
| R3         | `ui.stepper.current`         | current step                                                         | वर्तमान चरण                                                            |
| R3         | `ui.setting.regulatory`      | Regulatory floor                                                     | नियामक न्यूनतम                                                         |
| R3         | `ui.setting.commercial`      | Commercial                                                           | वाणिज्यिक                                                              |
| R3         | `ui.setting.effective`       | Effective {date}                                                     | {date} से प्रभावी                                                      |
| R3         | `ui.setting.pending`         | Pending check                                                        | जाँच लंबित                                                             |
| R3         | `ui.change.field`            | Setting                                                              | सेटिंग                                                                 |
| R3         | `ui.change.before`           | Before                                                               | पहले                                                                   |
| R3         | `ui.change.after`            | After                                                                | बाद में                                                                |
| R3         | `ui.change.effective`        | Effective from {date}                                                | {date} से प्रभावी                                                      |
| R3         | `ui.change.consequences`     | Consequences                                                         | परिणाम                                                                 |
| R3         | `ui.change.maker`            | Maker: {name} · {at}                                                 | मेकर: {name} · {at}                                                    |
| R3         | `ui.change.checker`          | Checker: {name} · {at}                                               | चेकर: {name} · {at}                                                    |
| R3         | `ui.change.checker_awaiting` | Checker: awaiting · cannot be the maker                              | चेकर: प्रतीक्षा में · मेकर नहीं हो सकता                                |
| R3         | `ui.change.approve`          | Approve                                                              | स्वीकृत करें                                                           |
| R3         | `ui.change.return`           | Return with comment                                                  | टिप्पणी के साथ लौटाएँ                                                  |
| R3         | `ui.change.comment`          | Comment                                                              | टिप्पणी                                                                |
| R3         | `ui.change.own_change`       | You made this change. A different user must check it.                | यह परिवर्तन आपने किया है। किसी अन्य उपयोगकर्ता को इसकी जाँच करनी होगी। |
| R3         | `ui.history.label`           | History of {name}                                                    | {name} का इतिहास                                                       |
| R3         | `ui.history.current`         | current                                                              | वर्तमान                                                                |
| R3         | `ui.history.proposed`        | proposed                                                             | प्रस्तावित                                                             |
| R3         | `ui.history.scheduled`       | scheduled                                                            | निर्धारित                                                              |
| R3         | `ui.history.superseded`      | superseded                                                           | प्रतिस्थापित                                                           |
| R3         | `ui.timeline.label`          | Activity                                                             | गतिविधि                                                                |
| R3         | `ui.vidhi.title`             | Vidhi · AI assistant                                                 | विधि · एआई सहायक                                                       |
| R3         | `ui.vidhi.data_class`        | Data class: {value}                                                  | डेटा वर्ग: {value}                                                     |
| R3         | `ui.vidhi.autonomy`          | Autonomy: {value}                                                    | स्वायत्तता: {value}                                                    |
| R3         | `ui.vidhi.sources`           | Sources                                                              | स्रोत                                                                  |
| R3         | `ui.vidhi.why`               | Why this answer?                                                     | यह उत्तर क्यों?                                                        |
| R3         | `ui.vidhi.proposal`          | Proposed action · needs your approval                                | प्रस्तावित कार्रवाई · आपकी स्वीकृति आवश्यक                             |
| R3         | `ui.vidhi.approve`           | Approve                                                              | स्वीकृत करें                                                           |
| R3         | `ui.vidhi.dismiss`           | Dismiss                                                              | खारिज करें                                                             |
| R3         | `ui.vidhi.footer`            | AI-generated. Check before relying on it.                            | एआई द्वारा बनाया गया। भरोसा करने से पहले जाँचें।                       |
| R3         | `ui.upload.choose`           | Drop a file here or choose a file                                    | फ़ाइल यहाँ छोड़ें या चुनें                                             |
| R3         | `ui.upload.choose_many`      | Drop files here or choose files                                      | फ़ाइलें यहाँ छोड़ें या चुनें                                           |
| R3         | `ui.upload.scanning`         | Scanning                                                             | जाँच हो रही है                                                         |
| R3         | `ui.upload.clean`            | Scanned clean                                                        | जाँच में सुरक्षित                                                      |
| R3         | `ui.upload.blocked`          | Blocked                                                              | रोकी गई                                                                |
| R3         | `ui.upload.failed`           | Upload failed                                                        | अपलोड विफल                                                             |
| R3         | `ui.upload.files`            | Files                                                                | फ़ाइलें                                                                |
| R4         | `ui.chart.view_for`          | View for {title}                                                     | {title} का दृश्य                                                       |
| R4         | `ui.chart.chart`             | Chart                                                                | चार्ट                                                                  |
| R4         | `ui.chart.table`             | Table                                                                | तालिका                                                                 |
| R4         | `ui.chart.source`            | Source: {source}                                                     | स्रोत: {source}                                                        |
| R4         | `ui.chart.as_of`             | As of {date}                                                         | {date} तक                                                              |
| R4         | `ui.chart.exact`             | Exact amount                                                         | सटीक राशि                                                              |
| R4         | `ui.chart.share`             | Share (%)                                                            | हिस्सा (%)                                                             |
| R4         | `ui.chart.measure`           | Measure                                                              | माप                                                                    |
| R4         | `ui.chart.value`             | Value                                                                | मान                                                                    |
| R4         | `ui.chart.unit_lakh`         | ₹ lakh                                                               | ₹ लाख                                                                  |
| R4         | `ui.chart.unit_crore`        | ₹ crore                                                              | ₹ करोड़                                                                |
| R4         | `ui.chart.trend`             | Trend from {from} to {to}                                            | {from} से {to} तक का रुझान                                             |
