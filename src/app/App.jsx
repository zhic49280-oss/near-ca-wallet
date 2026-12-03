import { h, Fragment } from 'preact';
import { memo } from 'preact/compat';
import { useEffect, useLayoutEffect, useState } from 'preact/hooks';
import './i18n/apply.mjs';
import './lifecycle/index.mjs';
import {
  getLazySheetGroup,
  getLazyView,
  isFeatureLoaded,
  notifyFeatureDomCommitted,
  onFeatureLoaded
} from './store/feature-loader.mjs';
import {
  AppShellOverlays,
  AppHeader,
  OnboardingAndWalletViews,
  BottomNav
} from './views/AppShellViews.jsx';
import { CoreSheets } from './sheets/CoreSheets.jsx';
import { WalletAccountSheets } from './sheets/WalletAccountSheets.jsx';

function useFeatureVersion(featureName) {
  const [loaded, setLoaded] = useState(() => isFeatureLoaded(featureName));
  useEffect(() => {
    setLoaded(isFeatureLoaded(featureName));
    return onFeatureLoaded((name) => {
      if (name === featureName) setLoaded(true);
    });
  }, [featureName]);
  return loaded;
}

function LazyTabView({ id, feature, viewKey }) {
  const loaded = useFeatureVersion(feature);
  const Comp = loaded ? getLazyView(viewKey || feature) : null;
  useLayoutEffect(() => {
    if (loaded && Comp) notifyFeatureDomCommitted(`tab:${feature}`);
  }, [loaded, Boolean(Comp), feature]);
  if (Comp) return <Comp />;
  return (
    <section id={id} data-lazy-placeholder="1" className="view-section hidden">
      <div className="ios-glass-card text-center" style={{ padding: '24px', color: 'var(--text-secondary)', fontSize: '13px' }}>
        Loading...
      </div>
    </section>
  );
}

function LazySheetGroup({ feature, groupKey }) {
  const loaded = useFeatureVersion(feature);
  const Comp = loaded ? getLazySheetGroup(groupKey) : null;
  useLayoutEffect(() => {
    if (loaded && Comp) notifyFeatureDomCommitted(`sheet:${feature}`);
  }, [loaded, Boolean(Comp), feature]);
  return Comp ? <Comp /> : null;
}

const MemoAppShellOverlays = memo(AppShellOverlays);
const MemoAppHeader = memo(AppHeader);
const MemoOnboardingAndWalletViews = memo(OnboardingAndWalletViews);
const MemoBottomNav = memo(BottomNav);
const MemoCoreSheets = memo(CoreSheets);
const MemoWalletAccountSheets = memo(WalletAccountSheets);

export const App = memo(function App() {
  return (
    <Fragment>
      <MemoAppShellOverlays />

      <div className="app-shell">
        <MemoAppHeader />

        <main className="main-content">
          <MemoOnboardingAndWalletViews />
          <LazyTabView id="view-swap" feature="swap" viewKey="swap" />
          <LazyTabView id="view-perp" feature="perps" viewKey="perps" />
          <LazyTabView id="view-earn" feature="earn" viewKey="earn" />
          <LazyTabView id="view-hub" feature="hub-tools" viewKey="hub-tools" />
        </main>

        <MemoBottomNav />
      </div>

      <MemoCoreSheets />
      <MemoWalletAccountSheets />
      <LazySheetGroup feature="perps" groupKey="perps-sheets" />
      <LazySheetGroup feature="earn" groupKey="earn-sheets" />
      <LazySheetGroup feature="hub-tools" groupKey="hub-tools-sheets" />
    </Fragment>
  );
});

export default App;
