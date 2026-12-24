**When the change alters a flow or a structure** (who calls whom, the order of steps, where data
goes, which part depends on which), add one more section to the summary, between "Changes" and
"What to check". The runner draws it as two diagrams. Leave it out for every other change: a new
field, a corrected value, a text, a flow that is only longer by one step inside one file.

## Flow
<one or two sentences that say the same without the picture: how it went, and how it goes now>
Before:
- Browser -> API: posts the order
- API -> Database: saves it
After:
- Browser -> API: posts the order
- API -> Queue: hands it over
- Worker -> Database: saves it

- 2 to 12 steps on each side, each `- FROM -> TO: what happens`, the part after the colon optional.
- The same part has the same name everywhere. Names are short, for people, without `->`.
- **Before** is the code at the base commit and **After** the code of this change, as you read them
  yourself. A step that you did not see in the code is a wrong statement in the summary.
