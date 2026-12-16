import React, { createContext, useContext, useState, useEffect, useCallback, ReactNode } from 'react';
import { Language, Translations } from '../types/language';
import { ko } from '../locales/ko';
import { en } from '../locales/en';

interface LanguageContextType {
  language: Language;
  setLanguage: (lang: Language) => void;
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
  const [language, setLanguageState] = useState<Language>(initialLanguage);

  useEffect(() => {
    const sync = () => {
      let saved: string | null = null;
      try { saved = window.localStorage.getItem('language'); } catch { /* Storage can be blocked. */ }
      if (saved === 'ko' || saved === 'en') {
        setLanguageState(saved);
      } else {
        const primary = window.navigator.languages?.[0] || window.navigator.language;
        setLanguageState(/^ko(?:[-_]|$)/i.test(primary) ? 'ko' : 'en');
      }
    };
    sync();
    const onStorage = (event: StorageEvent) => {
      if (event.key === 'language' || event.key === null) sync();
    };
    window.addEventListener('languagechange', sync);
    window.addEventListener('storage', onStorage);
    return () => {
      window.removeEventListener('languagechange', sync);
      window.removeEventListener('storage', onStorage);
    };
  }, []);

  useEffect(() => { document.documentElement.lang = language; }, [language]);

  const setLanguage = useCallback((lang: Language) => {
    setLanguageState(lang);
    try { window.localStorage.setItem('language', lang); } catch { /* Current page still switches. */ }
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
    <LanguageContext.Provider value={{ language, setLanguage, t }}>
      {children}
    </LanguageContext.Provider>
  );
};
