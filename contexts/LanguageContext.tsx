import React, { createContext, useContext, useState, useEffect, useCallback, ReactNode } from 'react';
import { Language } from '../types/language';
import { ko } from '../locales/ko';
import { en } from '../locales/en';

export type LanguagePreference = Language | 'system';

interface LanguageContextType {
  language: Language;
  systemLanguage: Language;
  preference: LanguagePreference;
  setPreference: (value: LanguagePreference) => void;
  t: (key: string, params?: Record<string, string | number>) => string;
}

const LanguageContext = createContext<LanguageContextType | undefined>(undefined);

export const useLanguage = () => {
  const context = useContext(LanguageContext);
  if (!context) {
    throw new Error('useLanguage must be used within a LanguageProvider');
  }
  return context;
};

interface LanguageProviderProps {
  children: ReactNode;
  initialLanguage?: Language;
}

export const LanguageProvider: React.FC<LanguageProviderProps> = ({ children, initialLanguage = 'ko' }) => {
  const [preference, setPreferenceState] = useState<LanguagePreference>('system');
  const [systemLanguage, setSystemLanguage] = useState<Language>(initialLanguage);
  const language = preference === 'system' ? systemLanguage : preference;

  useEffect(() => {
    const readPreference = () => {
      try {
        const value = window.localStorage.getItem('language');
        setPreferenceState(value === 'ko' || value === 'en' ? value : 'system');
      } catch { /* Explicit choices still work for the current page. */ }
    };
    const readSystemLanguage = () => {
      const primary = window.navigator.languages?.[0] || window.navigator.language;
      setSystemLanguage(/^ko(?:[-_]|$)/i.test(primary) ? 'ko' : 'en');
    };
    readPreference();
    readSystemLanguage();
    const onStorage = (event: StorageEvent) => {
      if (event.key === 'language' || event.key === null) readPreference();
    };
    window.addEventListener('languagechange', readSystemLanguage);
    window.addEventListener('storage', onStorage);
    return () => {
      window.removeEventListener('languagechange', readSystemLanguage);
      window.removeEventListener('storage', onStorage);
    };
  }, []);

  useEffect(() => { document.documentElement.lang = language; }, [language]);

  const setPreference = useCallback((value: LanguagePreference) => {
    setPreferenceState(value);
    try { window.localStorage.setItem('language', value); } catch { /* Current page still switches. */ }
  }, []);

  const t = useCallback((key: string, params?: Record<string, string | number>): string => {
    const translations = language === 'ko' ? ko : en;
    
    // Handle dot notation for nested keys (e.g., 'settingsPage.korean')
    const keys = key.split('.');
    let value: any = translations.common;
    
    for (const k of keys) {
      if (value && typeof value === 'object' && k in value) {
        value = value[k];
      } else {
        return key; // Return key if not found
      }
    }

    if (typeof value !== 'string') {
      return key; // Return key if result is not a string
    }

    let text = value;

    if (params) {
      Object.entries(params).forEach(([paramKey, paramValue]) => {
        text = text.replace(`{${paramKey}}`, String(paramValue));
      });
    }

    return text;
  }, [language]);

  return (
    <LanguageContext.Provider value={{ language, systemLanguage, preference, setPreference, t }}>
      {children}
    </LanguageContext.Provider>
  );
};
