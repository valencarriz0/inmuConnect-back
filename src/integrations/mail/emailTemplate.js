import { fileURLToPath } from "node:url";

const logo = {
  filename: "inmuconnect-logo.png",
  path: fileURLToPath(new URL("./inmuconnect-logo.png", import.meta.url)),
  cid: "logo@inmuconnect",
};
const colors = {
  background: "#f5f5f5",
  surface: "#ffffff",
  text: "#171717",
  muted: "#525252",
  border: "#e5e5e5",
  primary: "#cafb42",
  accent: "#e9fbcb",
};
const bodyFont = "'DM Sans', Arial, sans-serif";
const headingFont = `'Space Grotesk', ${bodyFont}`;
const footer = "Este es un correo automático de InmuConnect.";
const htmlEntities = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };

function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, (character) => htmlEntities[character]);
}

export function buildBrandedEmail({ subject, title, description, action, details, note }) {
  const paragraphs = [description].flat();
  const detailLines = details?.lines ?? [];
  const notes = [note].flat().filter(Boolean);
  const text = [
    title,
    ...paragraphs,
    details && [details.heading, ...detailLines].join("\n"),
    `${action.label}: ${action.url}`,
    ...notes,
    footer,
  ].filter(Boolean).join("\n\n");

  const detailsHtml = details ? `
    <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="margin:0 0 24px;">
      <tr>
        <td bgcolor="${colors.accent}" style="background-color:${colors.accent};border-radius:8px;padding:14px 16px;overflow-wrap:anywhere;">
          <p style="margin:0;font-size:15px;line-height:22px;font-weight:700;">${escapeHtml(details.heading)}</p>
          ${detailLines.map((line) => `<p style="margin:4px 0 0;font-size:15px;line-height:22px;white-space:pre-line;">${escapeHtml(line)}</p>`).join("")}
        </td>
      </tr>
    </table>` : "";

  const html = `<!doctype html>
<html lang="es-AR">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>${escapeHtml(subject)}</title>
</head>
<body style="margin:0;padding:0;background-color:${colors.background};">
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" bgcolor="${colors.background}" style="background-color:${colors.background};">
    <tr>
      <td align="center" style="padding:32px 16px;">
        <!--[if mso]><table role="presentation" width="560" cellspacing="0" cellpadding="0" border="0"><tr><td><![endif]-->
        <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" bgcolor="${colors.surface}" style="max-width:560px;background-color:${colors.surface};border:1px solid ${colors.border};border-top:6px solid ${colors.primary};border-radius:12px;border-collapse:separate;color:${colors.text};font-family:${bodyFont};">
          <tr>
            <td style="padding:24px 24px 20px;border-bottom:1px solid ${colors.border};">
              <img src="cid:${logo.cid}" alt="InmuConnect" width="176" height="30" style="display:block;border:0;color:${colors.text};font-family:${headingFont};font-size:22px;font-weight:700;">
            </td>
          </tr>
          <tr>
            <td style="padding:28px 24px 32px;">
              <h1 style="margin:0 0 12px;font-family:${headingFont};font-size:28px;line-height:34px;font-weight:700;">${escapeHtml(title)}</h1>
              ${paragraphs.map((paragraph, index) => `<p style="margin:0 0 ${index === paragraphs.length - 1 ? 24 : 12}px;color:${colors.muted};font-size:16px;line-height:24px;overflow-wrap:anywhere;">${escapeHtml(paragraph)}</p>`).join("")}
              ${detailsHtml}
              <table role="presentation" cellspacing="0" cellpadding="0" border="0">
                <tr>
                  <td align="center" bgcolor="${colors.primary}" style="background-color:${colors.primary};border-radius:6px;mso-padding-alt:13px 20px;">
                    <a href="${escapeHtml(action.url)}" style="display:inline-block;padding:13px 20px;mso-padding-alt:0;color:${colors.text};font-family:${bodyFont};font-size:15px;font-weight:700;line-height:20px;text-decoration:none;">${escapeHtml(action.label)}</a>
                  </td>
                </tr>
              </table>
              ${notes.map((paragraph) => `<p style="margin:20px 0 0;color:${colors.muted};font-size:14px;line-height:21px;white-space:pre-line;">${escapeHtml(paragraph)}</p>`).join("")}
            </td>
          </tr>
        </table>
        <!--[if mso]></td></tr></table><![endif]-->
        <p style="margin:16px 0 0;color:${colors.muted};font-family:${bodyFont};font-size:13px;line-height:20px;">${footer}</p>
      </td>
    </tr>
  </table>
</body>
</html>`;

  return { subject, text, html, attachments: [logo] };
}
