# 📘 SCode Coepasco Online – Colleges of Education Past Questions

☀️ Empowering Learning Through Past Questions

Welcome to **SCode Coepasco Online**, a digital platform designed to make learning easier for trainees in Colleges of Education.  
Here, students can access organized past questions in PDF format by selecting their **University, Level, Semester, and Program**.

---

## 🚀 Features
- 📂 Access to past questions in structured PDF format
- 🔍 Search functionality for quick retrieval
- 🎓 Filter by University, Level, Semester, and Program
- 📱 Responsive design for mobile and desktop
- 🔒 Secure hosting with privacy and terms of use

---

## 📖 Usage
1. Visit [www.scode-coepasco.online](http://www.scode-coepasco.online)  
2. Select your **University, Level, Semester, and Program**  
3. Browse and download available **PDF past questions**  
4. Use the search bar to quickly locate specific materials  

---

## 📂 Project Structure
- `/public` → Static assets (CSS, JS, images)   
- `/docs` → Instructions and trainee guides  
- `/pdfs` → Past questions organized by category  

---

## ⚙️ Installation (For Developers)
Clone the repository and install dependencies:

```bash
git clone https://github.com/yourusername/scode-coepasco-online.git
cd scode-coepasco-online
npm install
##Design by Atubra Abraham SCode and PekiCOESRC26
```

## AI study helper

Each PDF has a **Solve with AI** link that opens a mobile-friendly page. The page loads a published answer key first and only uses live AI when a saved key is unavailable or the student requests fresh solutions. Students can open or download the original PDF, check page citations, and ask for simpler explanations, more detail, examples, or step-by-step answers. The **AI Study Library** provides searchable exam/quiz papers and saved answers, with a chat helper that searches the saved keys before offering a live question against a selected PDF.

GitHub Pages excludes the large source PDFs and internal processing folders from its deployment artifact to stay within the Pages size limit. Original PDF links and downloads use the public GitHub repository; the searchable index and published answer keys remain part of the site.

The GitHub Actions workflow `Build the searchable past-question archive` runs on PDF changes, daily, or manually. Each run processes at most 15 PDFs and makes no more than 15 AI calls by default; a persisted ceiling limits background solving to 30 AI calls per UTC day across chained runs. It extracts selectable text first and runs English Tesseract OCR locally for pages with little extracted text, scanning two pages in parallel while preserving document order. OCR text is saved under `.ai-cache/` by PDF blob SHA; `.ai-cache/manifest.json` maps each cache entry to its source filename and path. Solved answer keys are published as `ai-answers/<sha>.json`, and `ai-index/master-index.json` powers the searchable library. Partial solver progress, daily usage, and failures are tracked under `.ai-index/`; failed items back off for 23 hours. To retry them early, manually run the workflow with **Retry papers currently in the failure backoff period** enabled.

Configure free-tier provider credentials as GitHub repository Actions secrets for background archive processing. For each slot, add `AI_PROVIDER_1_URL`, `AI_PROVIDER_1_API_KEY`, and `AI_PROVIDER_1_MODEL`; `AI_PROVIDER_1_NAME` is optional. Repeat for slots `2` through `10` if needed. The workflow never prints keys. Only configure providers whose current plans permit the intended use; free tiers and quotas are determined by each provider and cannot be enforced by this application. GitHub Actions secrets do not configure the separate Vercel runtime.

The live answer endpoint supports up to ten providers using HTTPS OpenAI-compatible Chat Completions endpoints. Configure provider credentials separately in Vercel; never put API keys in HTML or Git:

```text
AI_PROVIDER_1_URL=https://provider.example/v1/chat/completions
AI_PROVIDER_1_API_KEY=replace_with_provider_key
AI_PROVIDER_1_MODEL=replace_with_model_id
AI_PROVIDER_1_NAME=Provider 1
```

Repeat with slot numbers `2` through `10` as needed. `NAME` is optional; URL, API key, and model are required together.

Optional Vercel settings (defaults shown):

```text
AI_MAX_PROVIDER_ATTEMPTS=2
AI_PROVIDER_TIMEOUT_MS=10000
AI_MAX_COMPLETION_TOKENS=700
AI_SOLVE_MAX_COMPLETION_TOKENS=2200
AI_PERSONALIZE_MAX_COMPLETION_TOKENS=700
AI_CONTEXT_CHAR_LIMIT=12000
AI_COOLDOWN_SECONDS=20
```

Attempt count must be 1-2, timeout 1000-10000 ms, single-answer and personalization completion tokens 100-1500, solution completion tokens 500-4000, context 1000-18000 characters, and cooldown 1-3600 seconds. The AI function allows up to 30 seconds so it can wait for up to two provider attempts. A timeout or provider failure can consume that provider's quota even when another provider eventually answers.
