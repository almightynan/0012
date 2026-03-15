# prompts

prompts used during development. frontend design and layout was AI-assisted, backend wiring was done manually.

---

**initial frontend layout**
> build a clean chat UI with a collapsable sidebar for session history, a message area that renders markdown, and a text area input that grows as you type. use tailwindcss, lucide icons, and a minimal black and white design. no color accents. use newsreader for the logo and schibsted grotesk for body text

---

**session sidebar**
> add a sessions list to the sidebar. each session shows its title truncated to one line with a delete button that appears on hover. clicking a session switches to it. new sessions get titled from the first message the user sends

---

**mobile responsiveness**
> make the sidebar work on mobile. it should be hidden by default on small screens, slide in as a fixed overlay with a semi transparent backdrop, and close when you tap outside it

---

**typing indicator**
> add a typing indicator that shows three bouncing dots while the model is generating a response. use the same bot avatar as the assistant messages

---

**delete confirmation modal**
> when the user clicks delete on a session, show a confirmation modal before actually deleting it. keep it simple, just a title, a short message, and cancel/delete buttons

---

**wrangler config**
> write a wrangler.jsonc for a cloudflare worker that uses workers AI, a Durable Object class called ChatAgent with sqlite migrations, a kv namespace for session metadata, and serves a vite build from the /dist folder as static assets
