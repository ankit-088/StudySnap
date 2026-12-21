# StudySnap

StudySnap is a Chrome extension for revising selected topics from ChatGPT conversations. Mark the first and last messages of a topic, give it a name, and jump back to either end. Save a local copy when you want to study offline.

## Install

1. Clone this repository or download and extract the ZIP.
2. Open `chrome://extensions` in Chrome 116 or newer and enable **Developer mode**.
3. Click **Load unpacked** and select the folder containing `manifest.json`.
4. Refresh any open ChatGPT tabs. Open a conversation and click StudySnap in Chrome’s Extensions menu.

No build step or API key is required. After updating the files, reload the extension and refresh ChatGPT.

## Study a topic

1. Choose **New bookmark**, then use **Mark start** and **Mark end** under the relevant messages. Click a selected marker again to clear it.
2. Enter a topic name and choose **Save bookmark**. Each conversation has its own bookmark list. Use **Go to start** or **Go to end** to revisit a message.
3. Choose **⋯ → Save for revision** to capture the messages between the markers. Keep the conversation open while StudySnap loads the range.
4. Select **Open revision** to read the saved text, tables, highlighted code and available images. Use **Revision library** to browse copies across chats.
5. Choose **Export to folder** and select a destination outside the repository. StudySnap creates a conversation subfolder with a standalone HTML file for the topic. Open it directly in a browser. Repeat exports get numbered filenames.

## Privacy and storage

Bookmarks point to the original chat. Revision copies live in Chrome’s local extension storage. Export important copies before removing the extension or clearing its data. Git backs up the source code only. Exported HTML can contain private conversations and embedded images.

StudySnap uses Chrome’s side panel, local storage and unlimited storage permissions. It runs on `chatgpt.com` and can retrieve image previews from `images.openai.com`. Available disk space still limits storage.

Image-heavy revisions transfer to the extension worker in acknowledged chunks. StudySnap checks the order, length and message count before saving the bookmark and revision together. A cancelled or interrupted transfer leaves the previous copy intact. The full revision still needs to fit in available memory.

The bookmark menus and library keep a lightweight list of topics in memory and follow local storage changes. The reader loads the selected revision on demand. Chrome versions without `storage.local.getKeys` still read all records once per view to build the list. Existing bookmarks need no migration.

## Known limitations

Long chats may need another capture attempt while older messages load. Expired or inaccessible images can be unavailable. General file attachments are outside the current export scope. A saved copy reflects the conversation at capture time. Use **Update revision copy** to refresh it.

## Development

Message detection and navigation live in `content.js` and `navigation.js`. The side panel manages bookmarks. `revision-capture.js` captures topics, and `revision.js` renders and exports them. Syntax highlighting uses the bundled [highlight.js library](vendor/highlight/LICENSE).

StudySnap preserves language labels when saving a revision. The viewer bundles 192 highlight.js grammars for offline use and tries common languages for unlabeled snippets. Ambiguous snippets may show “Code”. Unknown labels and blocks of 50,000 characters or more retain their text without highlighting. Use **Update revision copy** in the original chat to recapture missing labels, then export again to refresh standalone files.

For math, StudySnap saves the TeX annotation and display mode when available. The viewer uses local [KaTeX 0.19.1](vendor/katex/LICENSE) with its WOFF2 fonts embedded in the stylesheet. Standalone exports include the rendered equations and fonts without loading scripts. Older copies and unsupported expressions use MathML. To restore formatting missing from an older copy, use **Update revision copy** in the original chat and export again.

Run the optional browser regressions with `node --test tests/*-browser.cjs` after installing `playwright-core` and its Chromium build in your development environment. They use isolated profiles and synthetic messages.

For a quick smoke test, bookmark a range with code and images, jump to both markers, save it for revision, then open the exported HTML offline and compare it with the original.
