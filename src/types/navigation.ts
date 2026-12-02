import { Business } from './business';
import { ParsedContactDraft, ScannedContact } from '../features/contacts/types';
import { ParsedExcelSheet } from '../features/parser/excel';

export type RootStackParamList = {
  Login: undefined;
  Signup: undefined;
  MainTabs: undefined;
  BusinessDetails: {
    businessId: string;
    initialBusiness?: Business;
  };
  BlockedContacts: undefined;
  DigitalAutomation: undefined;
  ScanContactsHub: undefined;
  ReviewScannedContact: {
    draft?: ParsedContactDraft;
    existingId?: string;
    scannedImageUri?: string;
  };
  ScanContactDetail: {
    contactId: string;
  };
  ContactQRView: {
    contact: ScannedContact;
  };
  ImportContacts: {
    excelSheet?: ParsedExcelSheet;
  };
  CloudBackupSync: undefined;
};

export type MainTabParamList = {
  Contacts: undefined;
  Status: undefined;
  ScanCenter: undefined;
  Dialer?: undefined;
  Bestie?: undefined;
  Dashboard: undefined;
  Settings: undefined;
};
