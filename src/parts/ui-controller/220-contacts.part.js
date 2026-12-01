  // 联系人地址校验（EVM EIP-55 / Solana base58）与记录归一/去重在 src/domain/contacts/（浏览器 NearCAExecution.contacts，Node 旧测试 require 同一模块）；其余链编码校验由 crypto 引擎作 fallback 注入。
  let _contactsDomain;
  const contactsDomain = () => (_contactsDomain === undefined
    ? (_contactsDomain = ((typeof globalThis !== 'undefined' && globalThis.NearCAExecution && globalThis.NearCAExecution.contacts) || safeRequire('./domain/contacts/address.mjs') || null))
    : _contactsDomain);
  const detectContactFallback = (addr) => {
    const c = getCrypto() || {};
    const net = typeof c.detectAddressNetwork === 'function' ? c.detectAddressNetwork(addr) : null;
    if (!net) return null;
    const chk = typeof c.validateChainAddress === 'function' ? c.validateChainAddress(net, addr) : { valid: true };
    return { network: net, valid: typeof chk === 'boolean' ? chk : Boolean(chk && chk.valid) };
  };
  const checkContactAddress = (address) => {
    const d = contactsDomain();
    const c = getCrypto() || {};
    return d && typeof d.validateContactAddress === 'function'
      ? d.validateContactAddress({ address, keccak256: c.keccak256Bytes, base58Decode: c.base58Decode, fallbackValidate: detectContactFallback })
      : (detectContactFallback(address) || { network: null, valid: false });
  };
  function openContactsSheet() {
    _contactsPickerTarget = null;
    renderContactsList();
    openSheet('sheet-contacts');
  }
  function openContactsPicker(target) {
    if (target === 'swap') {
      const st = getState();
      const ft = resolveSwapToken(st.swap.fromAssetId, 0);
      const tt = resolveSwapToken(st.swap.toAssetId, 1);
      if (doesSwapRouteRequireSelfRecipient(ft, tt, st.swap.quoteData || null)) {
        showToast(t('当前路由仅支持当前钱包自收', 'Self-recipient required for this route'));
        return;
      }
    }
    _contactsPickerTarget = target;
    renderContactsList();
    openSheet('sheet-contacts');
  }
  function renderContactsList() {
    const st = getState();
    const listEl = $('contacts-list');
    if (!listEl) return;
    const fw = (typeof window !== 'undefined' && window.NearCAFramework) || (typeof globalThis !== 'undefined' && globalThis.NearCAFramework);
    if (fw && typeof fw.mountContactsPanel === 'function') {
      fw.mountContactsPanel(listEl, {
        contacts: Array.isArray(st.contacts) ? st.contacts : [],
        pickerTarget: _contactsPickerTarget,
        isEn: st.lang === 'en',
        shortenAddr
      });
    }
  }
  function addContactFromSheet() {
    const st = getState();
    const fw = (typeof window !== 'undefined' && window.NearCAFramework) || (typeof globalThis !== 'undefined' && globalThis.NearCAFramework);
    const name = ($('contact-name-input')?.value || '').trim();
    const address = ($('contact-addr-input')?.value || '').trim();
    if (!name || !address) return showToast(t('请填写备注名和地址', 'Enter contact name and address'));
    const check = checkContactAddress(address);
    if (!check.valid) return showToast(t('地址格式或校验和无效', 'Invalid wallet address or checksum'));
    if (!fw || fw.isDuplicateContact(st.contacts, address)) return showToast(t('该地址已在联系人列表中', 'Address already in contacts'));
    st.contacts.unshift(fw.createContactRecord({
      id: `c_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      name, address, network: check.network, createdAt: new Date().toISOString()
    }));
    st.saveContacts();
    if ($('contact-name-input')) $('contact-name-input').value = '';
    if ($('contact-addr-input')) $('contact-addr-input').value = '';
    renderContactsList();
    showToast(t('联系人已保存', 'Contact saved'));
  }
  async function deleteContactById(id) {
    const confirmed = await showConfirmDialogAsync(
      t('确认删除该联系人？', 'Delete this contact?'),
      { danger: true, title: t('删除联系人', 'Delete Contact'), confirmText: t('删除', 'Delete') }
    );
    if (!confirmed) return;
    const st = getState();
    const fw = (typeof window !== 'undefined' && window.NearCAFramework) || (typeof globalThis !== 'undefined' && globalThis.NearCAFramework);
    st.contacts = fw ? fw.removeContactById(st.contacts, id) : st.contacts.filter((c) => c.id !== id);
    st.saveContacts();
    renderContactsList();
  }
  function pickContactAddress(address) {
    const st = getState();
    const target = _contactsPickerTarget;
    if (target === 'send') {
      _contactsPickerTarget = null;
      const contactsSheet = $('sheet-contacts');
      if (contactsSheet) {
        contactsSheet.classList.remove('open');
        contactsSheet.setAttribute('aria-hidden', 'true');
      }
      openSheet('sheet-send');
      if ($('send-recipient-input')) $('send-recipient-input').value = address;
      handleSendRecipientInput();
    } else if (target === 'swap') {
      const fw = (typeof window !== 'undefined' && window.NearCAFramework) || (typeof globalThis !== 'undefined' && globalThis.NearCAFramework);
      const addrNet = checkContactAddress(address).network;
      const ft = resolveSwapToken(st.swap.fromAssetId, 0);
      const tt = resolveSwapToken(st.swap.toAssetId, 1);
      const destBc = String(tt?.blockchain || '').toLowerCase();
      const isCompatible = fw ? fw.isContactCompatibleWithNetwork(addrNet, destBc, EVM_CHAIN_KEYS)
        : (addrNet === destBc || (addrNet === 'evm' && EVM_CHAIN_KEYS.includes(destBc)));
      if (!isCompatible) {
        showToast(t(`该联系人地址不属于目标网络 (${destBc.toUpperCase()})`, `Contact address does not match destination network (${destBc.toUpperCase()})`));
        return;
      }
      _contactsPickerTarget = null;
      closeAllSheets();
      if (!doesSwapRouteRequireSelfRecipient(ft, tt, st.swap.quoteData || null)) {
        st.swap.recipientAddress = address;
        if ($('swap-recipient-input')) $('swap-recipient-input').value = address;
      }
    } else {
      closeAllSheets();
    }
  }
