import { jsx as _jsx, Fragment as _Fragment, jsxs as _jsxs } from "react/jsx-runtime";
import { createRoot } from "react-dom/client";
import { FeedbackSymbol } from "./FeedbackSymbol";
import { SprachFeedbackAnzeige } from "./SprachFeedbackAnzeige";
// Imported once by main.tsx. The round feedback button gets a root of its own at the end of
// <body>, so it lies above every view (also the mock exam and focus mode) without any view
// having to know about it. It talks to the dialog in the shell through ./anfrage.
const wurzel = document.createElement("div");
wurzel.id = "feedback-symbol";
document.body.appendChild(wurzel);
createRoot(wurzel).render(_jsxs(_Fragment, { children: [_jsx(FeedbackSymbol, {}), _jsx(SprachFeedbackAnzeige, {})] }));
