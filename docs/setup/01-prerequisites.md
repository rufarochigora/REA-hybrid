# 1. Prerequisites (do this once)

You need three things on your computer. Everything else is installed by `npm`.

## 1.1 Node.js 20 or newer
1. Go to <https://nodejs.org> and download the **LTS** installer (version 20 or 22).
2. Run it with the default options.
3. Open a **new** terminal and check:
   ```
   node -v     # should print v20.x or higher
   npm -v      # should print 10.x or similar
   ```

## 1.2 Visual Studio Code
Download from <https://code.visualstudio.com>. When you open this project, VS Code will offer to install the
recommended extensions (ESLint, Prettier, Tailwind CSS IntelliSense, Prisma, Vitest, Playwright). Click **Install**.

## 1.3 Git (optional, recommended)
<https://git-scm.com/downloads>. Only needed if you want version control.

## 1.4 Docker Desktop (optional)
Only needed for the container set-up in `06-docker.md`. Skip it for normal development.

## Windows tips
- Use the VS Code terminal (**Terminal → New Terminal**). PowerShell and Command Prompt both work.
- If PowerShell says scripts are disabled, run once: `Set-ExecutionPolicy -Scope CurrentUser RemoteSigned`.
- Unzip the project to a short path such as `C:\dev\hybrid-sim`, not inside OneDrive or a deeply nested folder.

Next: `02-install-and-run.md`
