import { useAppData } from '../context/AppDataContext';
import type { FilterScope } from '../types/domain';
import { SegmentedControl } from './Chip';

export function ScopeToggle() {
  const { scope, setScope, getMemberLabel } = useAppData();
  return (
    <SegmentedControl<FilterScope>
      accessibilityLabel="Whose entries to show"
      value={scope}
      onChange={setScope}
      options={[
        { key: 'combined', label: 'Combined' },
        { key: 'me', label: getMemberLabel('me') },
        { key: 'spouse', label: getMemberLabel('spouse') },
      ]}
    />
  );
}
