import { LifeCollectionView } from '../../features/workspace/LifeCollectionView';
import { JournalBand, JournalGate } from '../../features/workspace/journal/JournalGate';
import { FINANCE_CONFIG, HOBBY_CONFIG } from '../../features/workspace/lifeConfigs';
import { PersonalCrmView as BespokePersonalCrmView } from './PersonalCrmView';
import { PlacesLibraryView as BespokePlacesLibraryView } from './PlacesLibraryView';
import { TravelPlannerView as BespokeTravelPlannerView } from './TravelPlannerView';
import { WishlistPurchasesView as BespokeWishlistPurchasesView } from './WishlistPurchasesView';
import { JournalWorkspaceView } from './JournalReflectionView';

export const PersonalCrmView = () => <BespokePersonalCrmView />;
export const FinanceSubscriptionsView = () => <LifeCollectionView config={FINANCE_CONFIG} />;
export const TravelPlannerView = () => <BespokeTravelPlannerView />;
export const HobbyStudioView = () => <LifeCollectionView config={HOBBY_CONFIG} />;
export const WishlistPurchasesView = () => <BespokeWishlistPurchasesView />;
export const PlacesLibraryView = () => <BespokePlacesLibraryView />;
export const JournalReflectionView = () => <JournalGate><JournalWorkspaceView band={<JournalBand />} /></JournalGate>;
