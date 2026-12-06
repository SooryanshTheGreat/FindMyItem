export const SITE_CONFIG = {
  copyrightOwner: 'SooryanshTheGreat',
  getCopyrightText(year = new Date().getFullYear()) {
    return `© ${year} ${this.copyrightOwner}. All rights reserved.`
  },
  linkedinLabel: 'Follow me on LinkedIn',
  linkedinUrl: 'https://www.linkedin.com/in/sooryansh-narayan-2927b6454/',
  githubLabel: 'GitHub',
  githubUrl: 'https://github.com/SooryanshTheGreat',
  madeByText: 'Made with Love by Bharat Mata ke Babbar Sher',
  supportEmail: 'findmyitemofficial@gmail.com',
}

// TODO: Replace placeholders with your actual campus security / lost-and-found desk details before launch.
export const OFFICE_INFO = {
  name: 'Campus Security & Lost-and-Found Office', // TODO: Set official office name
  location: 'Main Administrative Block, Ground Floor, Room G-12 (Next to Main Gate)', // TODO: Set exact building/room
  hours: 'Mon–Sat, 9:00 AM – 6:00 PM (Closed Sundays & Public Holidays)', // TODO: Set official opening hours
  bringList: ['Your Campus / Student ID Card', 'Your Registered Phone'],
  safetyNote: 'Keep the item safe until you hand it over.',
}
// Build trigger check
