import { useId, useState } from 'react';
import { IconButton, ListItemText, Menu, MenuItem, Tooltip } from '@mui/material';
import { Check, Translate } from '@mui/icons-material';
import { useLanguage, type LanguagePreference } from '../contexts/LanguageContext';

const languageNames = { ko: '한국어', en: 'English' } as const;
const options = ['system', 'ko', 'en'] as const satisfies readonly LanguagePreference[];

export default function LanguageSwitcher() {
  const { language, systemLanguage, preference, setPreference, t } = useLanguage();
  const [anchor, setAnchor] = useState<HTMLElement | null>(null);
  const id = useId();
  const open = Boolean(anchor);
  const label = (value: LanguagePreference) => value === 'system' ? t('system') : languageNames[value];
  const activeLabel = preference === 'system'
    ? `${label(preference)} (${languageNames[systemLanguage]})`
    : label(preference);

  return <>
    <Tooltip title={activeLabel}>
      <IconButton
        id={`${id}-button`}
        color="inherit"
        aria-label={t('changeLanguage')}
        aria-haspopup="menu"
        aria-controls={open ? `${id}-menu` : undefined}
        aria-expanded={open}
        onClick={event => setAnchor(event.currentTarget)}
      >
        <Translate />
      </IconButton>
    </Tooltip>
    <Menu
      anchorEl={anchor}
      open={open}
      onClose={() => setAnchor(null)}
      slotProps={{ list: { id: `${id}-menu`, 'aria-labelledby': `${id}-button` } }}
      transformOrigin={{ horizontal: 'right', vertical: 'top' }}
      anchorOrigin={{ horizontal: 'right', vertical: 'bottom' }}
    >
      {options.map(value => <MenuItem
        key={value}
        role="menuitemradio"
        aria-checked={preference === value}
        selected={preference === value}
        onClick={() => { setPreference(value); setAnchor(null); }}
      >
        <ListItemText
          primary={<span lang={value === 'system' ? language : value}>{label(value)}</span>}
          secondary={value === 'system' ? <span lang={systemLanguage}>{languageNames[systemLanguage]}</span> : undefined}
        />
        {value === preference && <Check fontSize="small" sx={{ ml: 2 }} />}
      </MenuItem>)}
    </Menu>
  </>;
}
