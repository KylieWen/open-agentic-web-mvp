# Open Agentic Web — 60-second entrant video script

Record the Harbor public page at https://kyliewen.github.io/open-agentic-web-mvp/ in a current Chrome or Edge browser. Use a clean 1280×720 or 1920×1080 recording. No music is required; the entrant should speak the lines below on camera or as a voice-over.

## 0–7 seconds — problem and introduction

**Screen:** Harbor landing page, cursor visible.

**Entrant:**  
“I built Harbor and Atlas to demonstrate how two agentic websites can discover each other, ask permission before sharing data, and compose a useful task across site boundaries.”

## 7–18 seconds — discovery and consent

**Screen:** Click **Discover**. Stop on the consent dialog before approving it.

**Entrant:**  
“Harbor reads Atlas's public manifest and network artifacts. Notice that it asks for consent before any third-party request. The peer URL names an exact network, and the caller validates the returned graph before running it.”

**Screen:** Approve consent and show the exact `city_guide` match.

## 18–35 seconds — cross-site composition

**Screen:** Enter a rainy-day Seattle request, enable **Save trip**, and click **Run**.

**Entrant:**  
“Harbor's concierge delegates to its planner, resolves the published city-guide link, and runs Atlas's graph inside the caller runtime. The caller keeps its own router and credentials; the peer only contributes public artifacts and instructions.”

**Screen:** Show the trace entries for peer loading, invocation, and tool results.

## 35–47 seconds — write confirmation and privacy

**Screen:** Stop on the write confirmation dialog.

**Entrant:**  
“Before saving the trip, Harbor shows the action, origin, arguments, and request ID. The write is idempotent and stored only in this browser. Private context is denied by default; only the explicitly allowed trip ID crosses the peer boundary.”

**Screen:** Approve the write and show the result with MoPOP, the library, and the local receipt.

## 47–57 seconds — static public deployment and close

**Screen:** Show the result and the public URL. Briefly open the Atlas direct UI.

**Entrant:**  
“Both sites are public static demos on distinct HTTPS origins. The project has sixty passing unit tests and a public Chrome smoke test with zero API requests and zero JavaScript exceptions. It is a tested subset, not a claim of certification.”

**Screen:** End on the Harbor result and repository URL.

## Recording checklist

- [ ] Entrant is visible or clearly audible explaining the project.
- [ ] Total runtime is under two minutes.
- [ ] Consent is visible before the first Atlas request.
- [ ] Named-link resolution and cross-site composition are visible.
- [ ] Write confirmation appears before the local receipt.
- [ ] No passwords, API keys, private notes, or personal data appear.
- [ ] No third-party trademarks, copyrighted music, or unlicensed assets are added.
- [ ] Upload the final video to YouTube as Public and provide the link on Devpost.
