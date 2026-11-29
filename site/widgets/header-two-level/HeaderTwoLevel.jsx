import { HeaderLayout } from '../header/Header.jsx';

/**
 * @kroy-title Двухуровневая шапка
 * @kroy-contract header
 */
export default function HeaderTwoLevel({ data }) {
    return <HeaderLayout data={data} twoLevel />;
}
