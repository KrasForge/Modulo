import { LifeCollectionView } from '../../features/workspace/LifeCollectionView';
import { JournalBand, JournalGate } from '../../features/workspace/journal/JournalGate';
import { FINANCE_CONFIG, HOBBY_CONFIG, JOURNAL_CONFIG, PERSONAL_CRM_CONFIG, PLACES_CONFIG, TRAVEL_CONFIG, WISHLIST_CONFIG } from '../../features/workspace/lifeConfigs';

export const PersonalCrmView = () => <LifeCollectionView config={PERSONAL_CRM_CONFIG} />;
export const FinanceSubscriptionsView = () => <LifeCollectionView config={FINANCE_CONFIG} />;
export const TravelPlannerView = () => <LifeCollectionView config={TRAVEL_CONFIG} />;
export const HobbyStudioView = () => <LifeCollectionView config={HOBBY_CONFIG} />;
export const WishlistPurchasesView = () => <LifeCollectionView config={WISHLIST_CONFIG} />;
export const PlacesLibraryView = () => <LifeCollectionView config={PLACES_CONFIG} />;
export const JournalReflectionView = () => <JournalGate><LifeCollectionView config={JOURNAL_CONFIG} band={<JournalBand />} /></JournalGate>;
