import { showToast } from './screens/shared/toast.js';
import { ensureClientContactFormIntegrity } from './client-contact-form-integrity.js';

const FORM_SELECTOR = '#app [data-pa-client-contact-form]';
const CARD_SELECTOR = '#app [data-pa-client-file] .ds-client-contact';
const STYLE_ID = 'client-contact-mobile-policy-v1';
const APPROVAL_ACTION_SELECTOR = '#app [data-pa-save-pending]';

function clean(value) {
  return String(value == null ? '' : value).trim();
}

function phoneDigits(value) {
  return clean(value).replace(/[^0-9]/g, '');
}

function isIsraeliMobile(value) {
  const digits = phoneDigits(value);
  return /^05[0-9]{8}$/.test(digits) || /^9725[0-9]{8}$/.test(digits);
}

function samePhoneNumber(a, b) {
  const first = phoneDigits(a);
  const second = phoneDigits(b);
  return Boolean(first && second && first === second);
}

function ensureMobilePolicyStyle() {
  if (document.getElementById(STYLE_ID)) return;
  const style = document.createElement('style');
  style.id = STYLE_ID;
  style.textContent = `
    #app .ds-client-contact__channel {
      display: inline-flex;
      align-items: baseline;
      gap: 4px;
      max-width: 100%;
    }
    #app .ds-client-contact__channel-label {
      flex: 0 0 auto;
      color: #475569;
      font-weight: 700;
    }
    #app .ds-client-contact__missing-mobile {
      display: inline-flex;
      align-items: center;
      width: fit-content;
      padding: 2px 6px;
      border: 1px solid #fed7aa;
      border-radius: 7px;
      background: #fff7ed;
      color: #9a3412 !important;
      font-weight: 700;
    }
    #app [data-pa-mobile-policy-hint] {
      display: block;
      margin-top: 4px;
      color: #64748b;
      font-size: 0.72rem;
      line-height: 1.35;
    }
  `;
  document.head.appendChild(style);
}

function setLabelText(input, value) {
  const label = input?.closest?.('label');
  if (!label) return;
  const textNode = Array.from(label.childNodes).find((node) => node.nodeType === Node.TEXT_NODE);
  if (textNode) textNode.textContent = value;
}

function normalizeContactFormChannels(form) {
  if (form.dataset.sourceRef) return;
  const mobileInput = form.querySelector('[name="mobile"]');
  const phoneInput = form.querySelector('[name="phone"]');
  if (!mobileInput) return;

  setLabelText(mobileInput, 'נייד');
  mobileInput.required = true;
  mobileInput.inputMode = 'tel';
  mobileInput.autocomplete = 'tel-national';
  mobileInput.placeholder = '05X-XXXXXXX';
  mobileInput.setAttribute('aria-required', 'true');

  if (phoneInput) {
    setLabelText(phoneInput, 'טלפון נוסף');
    phoneInput.inputMode = 'tel';
    phoneInput.autocomplete = 'tel';
  }

  if (phoneInput && samePhoneNumber(mobileInput.value, phoneInput.value)) {
    if (isIsraeliMobile(mobileInput.value)) phoneInput.value = '';
    else mobileInput.value = '';
  }

  const label = mobileInput.closest('label');
  if (label && !label.querySelector('[data-pa-mobile-policy-hint]')) {
    const hint = document.createElement('small');
    hint.dataset.paMobilePolicyHint = 'yes';
    hint.textContent = 'נדרש מספר נייד ישראלי תקין.';
    label.appendChild(hint);
  }
}

function annotateContactForms(root = document) {
  root.querySelectorAll?.(FORM_SELECTOR).forEach((form) => {
    if (form.dataset.paMobilePolicyAnnotated === 'yes') return;
    normalizeContactFormChannels(form);
    form.dataset.paMobilePolicyAnnotated = 'yes';
  });
}

function appendChannel(host, label, value, hrefPrefix) {
  const row = document.createElement('span');
  row.className = 'ds-client-contact__channel';

  const caption = document.createElement('span');
  caption.className = 'ds-client-contact__channel-label';
  caption.textContent = `${label}:`;

  const link = document.createElement('a');
  link.href = `${hrefPrefix}:${value}`;
  link.textContent = value;

  row.append(caption, link);
  host.appendChild(row);
}

function appendMissingMobile(host) {
  const badge = document.createElement('span');
  badge.className = 'ds-client-contact__missing-mobile';
  badge.textContent = 'חסר מספר נייד';
  host.appendChild(badge);
}

function replaceContactChannels(host, fields) {
  if (!host) return;
  host.replaceChildren();

  const mobile = clean(fields.mobile);
  const phone = clean(fields.phone);
  const email = clean(fields.email);

  if (mobile) appendChannel(host, 'נייד', mobile, 'tel');
  else appendMissingMobile(host);

  if (phone && !samePhoneNumber(phone, mobile)) appendChannel(host, 'טלפון', phone, 'tel');

  if (email) appendChannel(host, 'דוא״ל', email, 'mailto');
  else {
    const empty = document.createElement('span');
    empty.textContent = 'אין דוא״ל';
    host.appendChild(empty);
  }
}

function decorateVisibleContactCards(root = document) {
  root.querySelectorAll?.(CARD_SELECTOR).forEach((card) => {
    if (card.dataset.paMobilePolicyDecorated === 'yes') return;
    const host = card.querySelector('.ds-client-contact__channels');
    if (!host) return;

    const tel = clean(host.querySelector('a[href^="tel:"]')?.textContent);
    const email = clean(host.querySelector('a[href^="mailto:"]')?.textContent);
    const fields = isIsraeliMobile(tel)
      ? { mobile: tel, phone: '', email }
      : { mobile: '', phone: tel, email };

    card.dataset.paMobilePolicyDecorated = 'yes';
    replaceContactChannels(host, fields);
  });
}

function handleProposalApprovalClick(event) {
  const button = event.target?.closest?.(APPROVAL_ACTION_SELECTOR);
  if (!button) return;
  const targetStatus = clean(button.dataset.paTargetStatus);
  if (!['pending_approval', 'approved'].includes(targetStatus)) return;

  const form = button.closest('[data-pa-form]');
  const mobile = clean(form?.querySelector('[name="phone"]')?.value);
  if (isIsraeliMobile(mobile)) return;

  event.preventDefault();
  event.stopImmediatePropagation();
  const message = 'לפני שליחה לאישור יש לבחור איש קשר עם מספר נייד ישראלי תקין.';
  const error = form?.querySelector('[data-pa-form-error]');
  if (error) error.textContent = message;
  showToast(message, 'error', 3200);
}

function applyMobilePolicy(root = document) {
  ensureMobilePolicyStyle();
  ensureClientContactFormIntegrity(root);
  annotateContactForms(root);
  decorateVisibleContactCards(root);
}

applyMobilePolicy();
new MutationObserver(() => applyMobilePolicy()).observe(document.documentElement, {
  childList: true,
  subtree: true
});

document.addEventListener('click', handleProposalApprovalClick, true);
